"""A page's serialized transaction (`PageTransaction`), the claim changes made
under one, and the pages a session holds.

The transaction holds the lease on the page's log, so a page transition and a
change of the page's claim (`PageTransaction.take_claim`, `restore_page_claim`) each
order against every other. What may be appended under the lease is
`event_contracts`' to say, and how a line is written and read back is `event_log`'s.
The acknowledgement cursor (`acknowledged`) is read from the log under it.

Cold harness hooks ask which pages a session holds (`held_pages`), and Codex's tool
hook opens a transaction after every tool call, so process inspection (`harness`)
and page-event semantics (`activity`) are imported only in the functions that use
them."""

from __future__ import annotations

import sys
import time
import traceback
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path
from typing import TYPE_CHECKING, NamedTuple

from leaf.base.claims import CLAIM, claim_path, claims_lock, remove_claim
from leaf.base.event_reader import read_events
from leaf.base.files import list_revisions
from leaf.base.leases import serving_locked
from leaf.base.refusals import PageUnreadable, Refused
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
    append_records_unlocked,
    end_last_line,
    initialized,
    only_newline_missing,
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
    bounds the wait for the log's lock (`flocked`), and one already past raises
    TimeoutError even where the lock is free, since a hook that late may have its
    output discarded, so it must confirm nothing."""

    def __init__(self, page_dir: Path, *, deadline: float | None = None):
        self.page_dir = page_dir.resolve()
        self.deadline = deadline
        self._lock = None
        self._log = None
        self._events = None

    def __enter__(self):
        self._events = None
        if self.deadline is not None and time.monotonic() >= self.deadline:
            raise TimeoutError(f"the deadline for {self.page_dir} has passed")
        self._lock = flocked(self.page_dir / EVENTS_FILE, deadline=self.deadline)
        self._log = self._lock.__enter__()
        try:
            if only_newline_missing(self._log):
                end_last_line(self._log)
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

    def update_wake(self, wake: dict | None) -> None:
        """Set or clear the wake on the claim held under this page's lock."""
        claim = CLAIM.read(claim_path(self.page_dir))
        if claim is None:
            return
        if wake is None:
            claim.pop("wake", None)
        else:
            claim["wake"] = wake
        publish_claim(self.page_dir, claim)

    @property
    def events(self) -> list:
        if self._events is None:
            self._events = read_events(self.page_dir)
        return self._events

    def _append_records(self, records: list[dict]) -> list[dict]:
        """Write admitted records in one write under this transaction's log lease.

        The lease is this class's to hold, so the write is this class's to make;
        what makes a record admissible is not. Every record comes from
        `event_contracts.admitted_events`, through `append_all_admitted` or an
        activation (`revision_activation`), and nothing else here may append."""
        try:
            return append_records_unlocked(
                self._log,
                records,
                self.events,
                lambda record: session_context(record.get("session"), self.claim),
            )
        finally:
            self._events = None

    @property
    def cursor(self) -> int:
        return acknowledged(self.events)

    def owned_by(self, harness: Harness | None) -> bool:
        """Whether this page's claim still matches `harness`."""
        holder = self.holder(harness.session if harness else None)
        return not isinstance(holder, str) and claimant_matches(holder, harness)


def restore_page_claim(page_dir: Path, transition: ClaimTransition | None) -> None:
    """Undo a failed startup's claim, provided no successor replaced it, under the
    page's serving lock (`PageTransaction.restore_claim`)."""
    if transition is None:
        return
    with serving_locked(page_dir), PageTransaction(page_dir) as page:
        page.restore_claim(transition)


def held_pages(session_id: str | None) -> list:
    """Active pages one session holds, or every session when id is None. A
    reader that must keep running for the rest, as a hook or a watch must, reads
    each inside `reading_page` and skips one it can't read."""
    pages = {
        Path(claim["page"])
        for claim in claim_records(session_id)
        if claim_is_active(claim) and initialized(Path(claim["page"]))
    }
    return sorted(pages, key=str)


@contextmanager
def reading_page(page_dir: Path) -> Generator[None]:
    """Refuse the page a reader of all the session's pages reads in this block as
    unreadable (`refusals.PageUnreadable`) where the reading fails, whichever of its
    readings fails. Any other refusal, or a page whose files went while it was read,
    passes as it came.

    A package broken since `page init` refuses the reading, or merges and fails
    whatever reads the damage, since a reader takes the registry unvalidated
    (`layer.compose_vocabulary`). So a reading that failed any other way has the
    registries its revisions select validated, to tell a broken package from an
    unreadable log or a fault of Leaf's. A broken sheet or module fails no reading,
    since only composing the layer judges those."""
    try:
        yield
    except (FileNotFoundError, PageUnreadable):
        raise
    except Exception as error:
        from leaf.source.registry.contract import RegistryError
        from leaf.source.registry.storage import IncompatibleLayer

        if isinstance(error, RegistryError) and not isinstance(
            error, IncompatibleLayer
        ):
            raise PageUnreadable(str(error), page_dir, damaged=True) from error
        if isinstance(error, Refused):
            raise
        if refused := _refused_registry(page_dir):
            raise PageUnreadable(str(refused), page_dir, damaged=True) from error
        frames = traceback.extract_tb(error.__traceback__)
        at = (
            f" ({Path(frames[-1].filename).name}:{frames[-1].lineno})" if frames else ""
        )
        raise PageUnreadable(
            f"{type(error).__name__}: {error}{at}", page_dir
        ) from error


def _refused_registry(page_dir: Path) -> Refused | None:
    """Why the registry one of the page's revisions selects is refused, or None where
    none is. A validation that fails without refusing says nothing of the packages, nor
    does a page whose log, or whose versions' files, can't be read."""
    from leaf.source.layer import selected_registry
    from leaf.source.registry.contract import RegistryError
    from leaf.source.revision_artifact import read_revision

    try:
        revisions = list_revisions(page_dir)
    except Exception:
        return None
    for revision in revisions:
        try:
            selected_registry(
                read_revision(page_dir, revision).manifest["layer"], page_dir
            )
        except RegistryError as refused:
            return refused
        except Exception:
            continue
    return None


def acknowledged(events: list) -> int:
    """The acknowledgement cursor: the seq this log's input is confirmed received
    through, the greatest `through` among its `ack` events, or 0 before any.

    The ack (`delivery.receive_batch`) writes the event under the page transaction
    in the log whose position it confirms, so a cursor is never past its own log's
    end, and a log `page init` starts afresh has none."""
    return max(
        (event["through"] for event in events if event["kind"] == "ack"),
        default=0,
    )


def unacknowledged(events: list, cursor: int) -> list:
    """Attention-marked events past the page's acknowledgement cursor.

    Delivery, the unpicked-input Stop guard and the idle gate read the same
    admission decision. The user-facing count (`user_unacknowledged`) includes only user input;
    workers' reports and page errors wake the agent without increasing that count.
    """
    return [e for e in events if e["seq"] > cursor and requires_agent_attention(e)]


def requires_agent_attention(event: dict) -> bool:
    """Admission's decision that this event changes work the agent owes.

    A record without the admitted decision is absent input.
    """
    return event.get("attention") is True
