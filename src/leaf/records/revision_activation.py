"""Activate a checked source as the page's next revision, under the page transaction
its caller holds (`activate_checked_source`, `activate_checked_event`), and finish an
activation an interruption left (`finish_activations`). Nothing here opens a
transaction: `revisioning.activate_source` does, for a read that activates the
source, and the transaction finishes an interrupted activation as it opens.

When a revision drops the passage an open thread is anchored to, activation appends
a `reanchor` event in the same log transaction, which moves the thread to the
section that survives or detaches it. A reply that moves the thread itself
(`--quote`/`--element`/`--part`/`--detach`) takes precedence. A `reanchor` adds no
message and answers no update.

`activate_checked_event` activates the revision a reply or `version` event needs
together with that event. It computes reanchors against the log with that event
appended, because a stamp can reopen a thread by retracting the action that settled
it. It stages the revision's files, appends the event naming the staged bundle in
`activation`, and writes the revision marker last. If that is interrupted, the next
`PageTransaction` finishes it (`finish_activations`) before anyone else reads or
writes the page.

A revision a read activates has no reply or `version` event to name it, so its
activation appends an `activation` event naming the bundle, before the reanchors it
causes, when a revision already stands before it. A fresh page, a sample and a
published page's first read write nothing to the log. An event naming the bundle is
the first of its activation: the activation's prerequisite, which
`finish_activations` completes, and its seq is the revision's place. A first
revision a read activates has no prerequisite, so one interrupted before its marker
stays absent until a read activates the source again; a first revision a reply or
stamp activates has that event as its prerequisite, and the next transaction
finishes it. A refused reply or stamp appends nothing, its revision included.

The event naming a revision that replaces another also records what the replaced
revision held that the new one doesn't (`replaced_revisions.replaced`), so no later
reading parses the replaced revision for it.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import TYPE_CHECKING, NamedTuple

from leaf.base.files import latest_revision, list_revisions
from leaf.base.state import now_iso
from leaf.log.projection import page_reading
from leaf.log.replaced_revisions import replaced
from leaf.records.authored_checks.source_history import (
    EMPTY_READING,
    PredecessorReading,
    revision_reanchors,
)
from leaf.records.event_contracts import (
    OpenTransaction,
    admitted_event,
    append_admitted,
    append_all_admitted,
)
from leaf.records.page_view import CandidatePageView
from leaf.source.revision_artifact import (
    activate_artifact,
    artifact_name,
    read_revision,
    stage_artifact,
    staged_reading,
)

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


def _append_reanchors(page, revision, moves, *, view=None):
    for thread, anchor in moves.items():
        append_admitted(
            page,
            {
                "kind": "reanchor",
                "author": "page",
                "revision": revision,
                "thread": thread,
                "anchor": anchor,
            },
            view=view,
        )


def finish_activations(page: OpenTransaction, pending: list[dict]) -> None:
    """Finish each journaled activation `files.unfinished_activations` found,
    before any transaction consumer reads the page.

    An admitted prerequisite names the exact durable bundle. The saved source is
    irrelevant to recovery, and bundles staged without a prerequisite stay absent.
    The revision marker is last, after every required anchor transition.
    """
    for event in pending:
        revision = event["revision"]
        reading = staged_reading(page.page_dir, event["activation"])
        previous = max(
            (value for value in list_revisions(page.page_dir) if value < revision),
            default=0,
        )
        predecessor = PredecessorReading(
            previous,
            revision,
            False,
            previous,
            read_revision(page.page_dir, previous) if previous else EMPTY_READING,
        )
        moves, _advice = revision_reanchors(
            page.events, reading, predecessor, candidate_revision=revision
        )
        _append_reanchors(
            page,
            revision,
            moves,
            view=CandidatePageView(
                page.page_dir, revision, reading, event["activation"]
            ),
        )
        activate_artifact(page.page_dir, event["activation"], reading)


def replacement(events: list, checked: SourceCheck) -> dict:
    """What the event naming `checked`'s revision records of the live revision it
    replaces, read on `events`; nothing where none is live: `replaced`
    (`replaced_revisions`), and `restated`, the ids the new revision marks rewritten
    and the replaced one doesn't (`$restated`), which take back the decisions resting
    on them whichever command activates the revision. A first revision has no decision
    to take back."""
    if not checked.revision.active:
        return {}
    previous = page_reading(checked.revision.previous, events, checked.revision.active)
    restated = sorted(checked.reading.document.restated - previous.document.restated)
    return {
        "replaced": replaced(previous, checked.reading),
        **({"restated": restated} if restated else {}),
    }


def _activation(revision: int, bundle: str, history: dict) -> dict:
    """The `activation` naming a revision a page read puts live."""
    return {
        "kind": "activation",
        "author": "page",
        "revision": revision,
        "activation": bundle,
        **history,
    }


def prospective_activation(
    page_dir: Path, events: list, checked: SourceCheck
) -> dict | None:
    """The `activation` that putting `checked`'s new revision live would append to
    `events`, admitted as that append admits it, for a reading that shows the
    candidate as live; None where it is the live revision or replaces none."""
    if checked.revision.unchanged or not checked.revision.active:
        return None
    revision = checked.revision.candidate
    assert checked.artifact is not None
    bundle = artifact_name(revision, checked.artifact)
    view = CandidatePageView(page_dir, revision, checked.reading, bundle)
    activation = _activation(revision, bundle, replacement(events, checked))
    return {
        "seq": (events[-1]["seq"] if events else 0) + 1,
        "ts": now_iso(),
        **admitted_event(view, events, activation),
    }


def _activate_checked(page, checked, event=None, *, follow: Sequence[dict] = ()):
    activation = planned_activation(page.page_dir, checked)
    if activation.error:
        return activation, None
    revision = activation.revision
    assert revision is not None
    moves = checked.reanchors or {}
    accepted = None
    bundle = (
        stage_artifact(page.page_dir, revision, checked.artifact)
        if activation.created
        else None
    )
    view = (
        CandidatePageView(page.page_dir, revision, checked.reading, bundle)
        if bundle
        else None
    )
    history = replacement(page.events, checked) if bundle else {}
    if event is not None:
        event = {
            **event,
            "revision": revision,
            **({"activation": bundle} if bundle else {}),
            **history,
        }
        # A stamp may take back the decision that resolved a quoted thread, and a
        # reply may close it (`--resolve`) or start its task (`--running`). Admit
        # them together before reading reanchors or making the revision discoverable.
        if follow:
            accepted, *_ = append_all_admitted(page, [event, *follow], view=view)
        else:
            accepted, _ = append_admitted(page, event, view=view)
        previous = checked.revision.active if activation.created else revision
        predecessor = PredecessorReading(
            previous,
            revision,
            False,
            previous,
            read_revision(page.page_dir, previous) if previous else EMPTY_READING,
        )
        moves, _advice = revision_reanchors(
            page.events,
            checked.reading,
            predecessor,
            candidate_revision=revision,
        )
    elif bundle and checked.revision.active:
        append_admitted(
            page,
            _activation(revision, bundle, history),
            view=view,
        )
    _append_reanchors(page, revision, moves, view=view)
    if bundle:
        activate_artifact(page.page_dir, bundle, checked.reading)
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
