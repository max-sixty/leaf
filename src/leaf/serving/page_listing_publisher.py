"""Disposable page-listing delivery, computed by each serving page alone.

The document and log remain the authority. A server publishes their canonical
activity fold to state-home page-listings/<page-key>.json, together with its title, its
working directory, its agent name, the user's On Me items and open unread thread
headers, and its thread counts, which neighbors, `leaf page list`, and Leaf's Claude
Code band show.
The record is bound to service.server_id, so another server
incarnation cannot inherit it; the server lease decides whether any listing exists.
Deleting every listing only hides neighbors until their next maintenance look. No
server removes its own listing, since a server can die without a last word; the reader
that finds a readable listing's server lease unheld deletes it
(`presence.other_pages`).

A per-page producer checks this page's inputs and live harness, process and waiter
facts every presence-cache interval, at the fold's next transition, or immediately
when an admitted browser event calls `nudge()`. Retained
servers spend no native subscriptions on maintenance. Changed inputs or a due
transition trigger a local transaction and fold; quiet looks never reread the
log or document. Only changed listing content is replaced. Neighbor consumers read
this small output and server liveness, without folding any neighboring page.
A change in those facts is also how the server learns that the claimant's turn was
interrupted, which runs no hook, so the producer then messages a claimant whose
interrupted turn left input nothing will carry (`wake.wake_interrupted`). Each refresh
also dispatches model title inference (`thread_titles.title_untitled_threads`) for open
untitled threads once the claimant can answer, so a session's first page whose
follower starts after `leaf server start` or `leaf page claim` still gets model titles.
Each change also sets `moved`, which the render check of handed-over work sleeps on
(`handover_pass.HandoverPass`).
The lifetime supervisor runs independently: a page writer holding the transaction
must never prevent a stop. A failure in page-listing publication is recorded in
`observations.jsonl` (`page_listing_publication_failed`), once while its traceback
repeats (`server_lifetime.note_server_fault`), and retried on `detached.retry_delay`,
leaving the serving process up and keeping the last published listing until a refresh
succeeds so a transient or authoring fault cannot take the page offline.
"""

import threading
import time
from datetime import datetime
from pathlib import Path

from leaf.agents.presence import (
    PRESENCE_CACHE_S,
    live_facts,
)
from leaf.agents.thread_titles import title_untitled_threads
from leaf.agents.wake import wake_interrupted, wake_retry_at
from leaf.base.detached import retry_delay
from leaf.base.page_listings import PAGE_LISTING, page_listing_path
from leaf.base.page_memory import memory_of
from leaf.base.server import preview_metadata
from leaf.base.service import page_claim
from leaf.base.state import page_key
from leaf.serving.served_state.service import PageStateService
from leaf.serving.server_lifetime import note_server_fault
from leaf.source.page_inputs import page_reading


class PageListingPublisher:
    """The serving process's held input key and last delivered compact page listing."""

    def __init__(self, page_dir: Path, server_id: str):
        self.page_dir = page_dir
        self.memory = memory_of(page_dir)
        self.server_id = server_id
        self.service = PageStateService(page_dir, preview=preview_metadata(page_dir))
        self.reading = None
        self.live = None
        self.live_until = 0.0
        self.transition = None
        self.listing = None
        self.moved = threading.Event()
        self._titled_for: tuple[str, str] | None = None
        self._wake = threading.Event()
        self.path = page_listing_path(page_dir)
        self.path.parent.mkdir(parents=True, exist_ok=True)

    def nudge(self) -> None:
        """Wake the publisher loop to refresh immediately after a local mutation."""
        self._wake.set()

    def run(self) -> None:
        """Publish for this server process's lifetime, retrying failures on the
        canonical backoff ladder so publication faults never end the server."""
        failures = 0
        last_error = None
        while True:
            self._wake.clear()
            try:
                self.refresh()
            except Exception as error:
                failures += 1
                last_error = note_server_fault(
                    self.page_dir,
                    "page_listing_publication_failed",
                    error,
                    last_error,
                    failures=failures,
                )
                self._wake.wait(retry_delay(failures))
                continue
            failures = 0
            last_error = None
            delay = PRESENCE_CACHE_S
            if self.transition is not None:
                delay = min(delay, max(0.0, self.transition - time.time()))
            self._wake.wait(delay)

    def refresh(self) -> None:
        """Publish changed own inputs, including activity aging without a tab."""
        reading = page_reading(self.page_dir)
        claim = page_claim(self.page_dir)
        claim_id = claim["id"] if claim is not None else None
        if (
            claim_id is not None
            and self._titled_for != (reading, claim_id)
            and title_untitled_threads(self.page_dir)
        ):
            self._titled_for = (reading, claim_id)
        clock = time.monotonic()
        live = self.live
        if reading != self.reading or clock >= self.live_until:
            live = live_facts(self.page_dir, claim)
            self.live_until = clock + PRESENCE_CACHE_S
        due = self.transition is not None and time.time() >= self.transition
        if (
            reading == self.reading
            and live == self.live
            and not due
            and PAGE_LISTING.file(self.path).is_file()
        ):
            return
        # Read before the fold, so that a deadline passing during it is due at once.
        now = time.time()
        # Only an idle harness record with no watcher can mean an interrupted turn
        # left input nothing carries; `wake.wake_interrupted` decides from there.
        assert live is not None
        wake_interrupted(self.page_dir, live)
        listing, self.reading, self.live = self.service.page_listing()
        # Once the fold has taken a change in, no later look finds it moved.
        self.moved.set()
        deadline = listing["activity"]["next_transition_at"]
        activity_due = (
            datetime.fromisoformat(deadline).timestamp() if deadline else None
        )
        retry_due = wake_retry_at(page_claim(self.page_dir))
        deadlines = [t for t in (activity_due, retry_due) if t is not None and t > now]
        self.transition = min(deadlines) if deadlines else None
        if listing != self.listing or not PAGE_LISTING.file(self.path).is_file():
            PAGE_LISTING.write(
                self.path,
                {
                    "page": str(self.page_dir),
                    "page_key": page_key(self.page_dir),
                    "server_id": self.server_id,
                    "listing": listing,
                },
            )
            self.listing = listing
