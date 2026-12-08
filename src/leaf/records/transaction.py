"""A page's serialized transaction (`PageTransaction`), the claim changes made
under one, and the pages a session holds.

The transaction holds the lease on the page's log, so a page transition and a
change of the page's claim (`take_page_claim`, `restore_page_claim`) each order
against every other. What may be
appended under the lease is `event_contracts`' to say, and how a line is written and
read back is `event_log`'s. The acknowledgement cursor (`acknowledged`) is read from
the log under it.

A transaction finishes interrupted publications before admitting a reader
(`revision_publication.finish_publications`), appending through admission under
this same transaction.

Cold harness hooks ask which pages a session holds (`owned_pages`), and Codex's tool
hook opens a transaction after every tool call, so process inspection (`harness`),
page-event semantics (`activity`) and the finishing of a publication, which loads
admission (`revision_publication`), are imported only in the functions that use
them."""

from __future__ import annotations

import sys
from collections.abc import Callable
from contextlib import contextmanager
from pathlib import Path
from typing import TYPE_CHECKING, NamedTuple

from leaf.base.claims import CLAIM, claim_path, claims_lock, remove_claim
from leaf.base.files import unfinished_publications
from leaf.base.leases import serving_locked
from leaf.base.refusals import Refused
from leaf.base.service import (
    claim_is_active,
    claim_names_session,
    claim_reading,
    claim_records,
    claimant_matches,
    dead_session,
    page_claim,
    page_holder,
    prepare_claim,
    publish_claim,
    same_claim,
)
from leaf.base.sessions import session_lock_path
from leaf.base.state import EVENTS_FILE, flocked, replace_bytes
from leaf.log.event_log import (
    append_event_unlocked,
    end_last_line,
    initialized,
    read_events,
    session_context,
)

if TYPE_CHECKING:
    from leaf.base.harnesses.base import Harness


class ClaimTransition(NamedTuple):
    """One claim's publication (`PageTransaction.publishing_claim`), for its
    rollback (`PageTransaction.restore_claim`): the page's claim at this shape before
    it, the claim as its readers take it (`service.claim_reading`), and the bytes of
    each claim of another shape it removed (`service.publish_claim`), filled as it
    publishes."""

    previous: dict | None
    claim: dict
    displaced: dict[Path, bytes]


class PageTransaction:
    """One page transition serialized by its append-only log. A `deadline`
    bounds the wait for the log's lock (`flocked`)."""

    def __init__(self, page_dir: Path, *, deadline: float | None = None):
        self.page_dir = page_dir.resolve()
        self.deadline = deadline
        self._lock = None
        self._log = None
        self._events = None

    def __enter__(self):
        self._events = None
        self._lock = flocked(self.page_dir / EVENTS_FILE, deadline=self.deadline)
        self._log = self._lock.__enter__()
        try:
            end_last_line(self._log)
            if publications := unfinished_publications(self.page_dir, self.events):
                from leaf.records.revision_publication import finish_publications

                finish_publications(self, publications)
        except BaseException:
            self._lock.__exit__(*sys.exc_info())
            raise
        return self

    def __exit__(self, exc_type, exc, traceback):
        assert self._lock is not None
        self._lock.__exit__(exc_type, exc, traceback)

    @property
    def claim(self) -> dict | None:
        return page_claim(self.page_dir)

    @property
    def active_claim(self) -> dict | None:
        """The claim while its session lives, which a reader acting for that session
        acts by; who holds the page for a reader deciding whether it may act
        against its holder is `holder`'s."""
        claim = self.claim
        return claim if claim_is_active(claim) else None

    def holder(self, session_id: str | None) -> dict | str | None:
        """Who holds the page for a reader acting for `session_id`
        (`service.page_holder`)."""
        return page_holder(self.page_dir, self.claim, session_id)

    @property
    def delivery_owner(self) -> str | None:
        """The last logical owner, even after release, end or process restart.

        Another session's claim supersedes delivered authorizations; liveness
        and process generations do not.
        """
        claim = self.claim
        return claim["id"] if claim else None

    def claim_of(self, session_id: str) -> dict | None:
        """The claim, while the page is still `session_id`'s
        (`service.claim_names_session`)."""
        claim = self.claim
        return claim if claim_names_session(claim, session_id) else None

    def take_claim(self, harness: Harness) -> ClaimTransition:
        """Record this session as the page's watcher.

        The record carries the claimant's harness as well as its id, so every
        later reader — the page server, the append door, the Stop hook, none of
        them necessarily the claimant's own process — rebuilds what the claimant
        declared instead of reading its own environment."""
        with self.publishing_claim(prepare_claim(harness, self.page_dir)) as transition:
            pass
        return transition

    @contextmanager
    def publishing_claim(self, claim: dict):
        """Validate an intent, publish dependent resources, then acquire the page.

        Page then session is the lifecycle lock order. The session cannot end or
        replace its generation between intent validation and claim publication.
        The caller performs only short local publication while this lock stands;
        ownership is the final mutation, after those resources are ready. The
        caller also holds the page's serving lock (`leases.serving_locked`), taken
        before this transaction, so a claim never changes hands inside a change to
        the page's server (`hosting.restarting_server`); a page server commits its
        claim under its starter's.
        """
        with flocked(session_lock_path(claim["id"])):
            projected = claim_reading(claim)
            assert projected is not None  # a claim reads as one
            if not claim_is_active(projected):
                raise Refused(dead_session(projected))
            transition = ClaimTransition(self.claim, projected, {})
            yield transition
            transition.displaced.update(publish_claim(self.page_dir, claim))

    def restore_claim(self, transition: ClaimTransition) -> None:
        """Roll back one failed claim without erasing a successor's, putting back
        what it replaced: the previous claim at this shape and, unread, each claim
        of another shape the publication removed. The caller holds the page's
        serving lock, as for `publishing_claim`."""
        if not same_claim(self.claim, transition.claim):
            return
        path = claim_path(self.page_dir)
        if transition.previous is None:
            remove_claim(path)
        else:
            # The claim's own keys, less what its reading took from its session.
            publish_claim(
                self.page_dir,
                {
                    key: value
                    for key, value in transition.previous.items()
                    if key in CLAIM.schema["properties"]
                },
            )
        with flocked(claims_lock()):
            for other, stored in transition.displaced.items():
                replace_bytes([(other, stored, False)])

    def update_wake(
        self, transition: Callable[[dict | None], dict | None]
    ) -> dict | None:
        """Atomically apply a wake state transition to this page's claim under
        the page transaction lock, returning the written wake state or None if
        no claim stood or `transition` declined to move."""
        claim = CLAIM.read(claim_path(self.page_dir))
        if claim is None:
            return None
        next_wake = transition(claim.get("wake"))
        if next_wake is None:
            return None
        publish_claim(self.page_dir, {**claim, "wake": next_wake})
        return next_wake

    def clear_wake(self, predicate: Callable[[dict], bool]) -> bool:
        """Remove `wake` from this page's claim under the page transaction lock
        when present and matching `predicate` (e.g. a due backoff whose pending
        work has since settled)."""
        claim = CLAIM.read(claim_path(self.page_dir))
        wake = claim.get("wake") if claim is not None else None
        if claim is None or wake is None or not predicate(wake):
            return False
        publish_claim(
            self.page_dir,
            {key: value for key, value in claim.items() if key != "wake"},
        )
        return True

    @property
    def status(self) -> dict:
        """The agent's declaration, as the log under this lease holds it
        (`activity.declaration`)."""
        from leaf.records.activity import declaration

        return declaration(self.events)

    @property
    def events(self) -> list:
        if self._events is None:
            self._events = read_events(self.page_dir)
        return self._events

    def _append_record(self, event: dict) -> dict:
        """Write one admitted record under this transaction's log lease.

        The lease is this class's to hold, so the write is this class's to make;
        what makes a record admissible is not. `event_contracts.append_admitted`
        is the one caller — every writer reaches the log through that door, and
        nothing else here may append."""
        try:
            return append_event_unlocked(
                self._log,
                event,
                self.events,
                context=session_context(event.get("session"), self.claim),
            )
        finally:
            self._events = None

    @property
    def cursor(self) -> int:
        return acknowledged(self.events)

    def watch_state(self, harness: Harness | None) -> str:
        holder = self.holder(harness.session if harness else None)
        if isinstance(holder, str) or not claimant_matches(holder, harness):
            return "lost"
        return "ended" if self.status["state"] == "closed" else "watching"


def take_page_claim(page_dir: Path) -> ClaimTransition | None:
    """Make the harness session the page's watcher, if a harness supplied one,
    under the page's serving lock (`PageTransaction.publishing_claim`).

    `server start` and `page claim` claim; waiting and authoring commands do not.
    A bare-shell serve makes no claim and therefore starts as persistent.
    """
    from leaf.base.harness import session_harness

    harness = session_harness()
    if not harness:
        return None
    with serving_locked(page_dir), PageTransaction(page_dir) as page:
        return page.take_claim(harness)


def claim_page(page_dir: Path) -> bool:
    return take_page_claim(page_dir) is not None


def restore_page_claim(page_dir: Path, transition: ClaimTransition | None) -> None:
    """Undo a failed startup's claim, provided no successor replaced it, under the
    page's serving lock (`PageTransaction.restore_claim`)."""
    if transition is None:
        return
    with serving_locked(page_dir), PageTransaction(page_dir) as page:
        page.restore_claim(transition)


def owned_pages(session_id: str | None) -> list:
    """Active pages owned by one session, or by every session when id is None. A
    reader that must keep running for the rest, as a hook or a watch must, reads
    each inside `refusals.reading_page()` and skips one it can't read."""
    pages = {
        Path(claim["page"])
        for claim in claim_records(session_id)
        if claim_is_active(claim) and initialized(Path(claim["page"]))
    }
    return sorted(pages, key=str)


def acknowledged(events: list) -> int:
    """The acknowledgement cursor: the seq this log's input is confirmed received
    through, the greatest `through` among its `receipt` events, or 0 before any.

    Receipt (`delivery.receive_batch`) writes the event under the page transaction
    in the log whose position it confirms, so a cursor is never past its own log's
    end, and a log `page init` starts afresh has none."""
    return max(
        (event["through"] for event in events if event["kind"] == "receipt"),
        default=0,
    )


def unacknowledged(events: list, cursor: int) -> list:
    """Attention-marked events past the page's acknowledgement cursor.

    Delivery, the unpicked-input Stop guard and the idle gate read the same
    admission decision. The user-facing pending count includes only user input;
    workers' reports and page errors wake the agent without increasing that count.
    """
    return [e for e in events if e["seq"] > cursor and requires_agent_attention(e)]


def requires_agent_attention(event: dict) -> bool:
    """Admission's decision that this event changes work the agent owes.

    A record without the admitted decision is absent input.
    """
    return event.get("attention") is True
