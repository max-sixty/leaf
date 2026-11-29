"""Transport-neutral reads of one page: its sources and its browser projection.

A page server reads either the page directory as it stands (`LivePage`) or a capture
frozen for a browser check or an export (`page_snapshot.PageSnapshot`). Both answer
the questions in `PageSource`. Every route and the state service read the page's
revisions, log, data and presence only through the source their server was given.
Files the page directory serves beside them, such as media
outside a captured data value, are still read from the directory under either source.
"""

from collections.abc import Mapping
from contextlib import AbstractContextManager, contextmanager
from pathlib import Path
from types import MappingProxyType
from typing import Protocol

from leaf.agents import presence as presence_model
from leaf.agents.thread import fit_title
from leaf.base.files import (
    latest_revision,
    missing_revision,
    published_versions,
    revision_names,
    stamped_version,
)
from leaf.base.rows import compact_activity
from leaf.log.event_log import read_events
from leaf.log.projection import page_reading
from leaf.log.provenance import revision_places, saved_after
from leaf.records.event_facts import EventFacts
from leaf.records.revision_publication import Activation
from leaf.records.revisioning import activate_source, held_activation
from leaf.records.transaction import PageTransaction
from leaf.serving.drafts import read_drafts
from leaf.serving.served_state import browser as served_browser
from leaf.serving.served_state import page as served_page
from leaf.serving.served_state.context import PageRead, read_page
from leaf.serving.served_state.document import browser_document
from leaf.serving.served_state.thread import thread_counts
from leaf.source import page_inputs
from leaf.source.data import read_data
from leaf.source.reading import SourceReading
from leaf.source.revision_artifact import (
    Resource,
    RevisionArtifact,
    read_artifact,
    read_revision,
)


class PageSource(Protocol):
    """What a page server reads about its page."""

    # Whether the page takes writes: file saves, user views, events and media.
    @property
    def writable(self) -> bool: ...
    # Each revision's immutable file name, in revision order.
    @property
    def revision_names(self) -> Mapping[int, str]: ...
    # Served bytes beside the revisions, by path, that the page directory may no
    # longer hold.
    @property
    def data_resources(self) -> Mapping[str, Resource]: ...

    def active_revision(self) -> int | None: ...
    def artifact(self, revision: int) -> RevisionArtifact: ...
    def revision(self, revision: int) -> SourceReading: ...
    def events(self) -> list[dict]: ...
    def published_versions(self, events: list[dict]) -> set[int]: ...

    def served_document(self) -> tuple[RevisionArtifact, int, int | None] | None:
        """The active revision as the root serves it, or None before the first."""

    def sample_inputs(self, revision: int) -> tuple[RevisionArtifact, list, dict]:
        """A revision's artifact with the log and data a sample's child starts
        from, read together."""

    def news(self) -> str:
        """The page's own reading, which a visible tab polls (`PageEndpoint._news`)."""

    def drafts(self) -> dict:
        """The user's unsent drafts with the store's identity and version
        (`drafts.py`), which a tab reads once the news names a store or version it
        hasn't heard."""

    def other_pages(self) -> list[dict]:
        """The machine's other live pages, which `/api/pages` answers apart from the
        page's reading, with no consistency between the two."""

    def state_read(
        self,
    ) -> AbstractContextManager[tuple[PageRead, str, str | None]]:
        """A context yielding the fold inputs, the news token, and the source error
        activation met."""

    def state_reading(self, reading: str, state: dict) -> str:
        """Finalize the state's source-specific refresh facts and return its token,
        from `state_read`'s."""


class LivePage:
    """The page directory, read anew for each question."""

    writable = True
    data_resources: Mapping[str, Resource] = MappingProxyType({})

    def __init__(self, page_dir: Path, layer_identity: dict | None = None) -> None:
        self.page_dir = page_dir
        self.layer_identity = layer_identity

    @property
    def revision_names(self) -> dict[int, str]:
        return revision_names(self.page_dir)

    def active_revision(self) -> int | None:
        return latest_revision(self.page_dir)

    def artifact(self, revision: int) -> RevisionArtifact:
        return read_artifact(self.page_dir, revision)

    def revision(self, revision: int) -> SourceReading:
        return read_revision(self.page_dir, revision)

    def events(self) -> list[dict]:
        return read_events(self.page_dir)

    def published_versions(self, events: list[dict]) -> set[int]:
        return set(published_versions(self.page_dir, events))

    def served_document(self) -> tuple[RevisionArtifact, int, int | None] | None:
        with PageTransaction(self.page_dir) as page:
            activate_source(self.page_dir, transaction=page)
            revision = latest_revision(self.page_dir)
            if revision is None:
                return None
            return (
                read_artifact(self.page_dir, revision),
                revision,
                stamped_version(page.events, revision),
            )

    def sample_inputs(self, revision: int) -> tuple[RevisionArtifact, list, dict]:
        with PageTransaction(self.page_dir) as page:
            artifact = read_artifact(self.page_dir, revision)
            return artifact, page.events, read_data(self.page_dir, artifact.registry)

    def drafts(self) -> dict:
        return read_drafts(self.page_dir)

    def news(self) -> str:
        """The token naming the page's current reading, the same one a state read
        would answer with now."""
        _activation, files = self._activated()
        return page_inputs.join_reading(
            files, presence_model.presence_reading(self.page_dir, files)
        )

    def _activated(self, page: PageTransaction | None = None) -> tuple[Activation, str]:
        """Activate the source, then stamp the page's files, in the order
        `PageEndpoint.page_state` explains. News and state reads both take their
        token here, so after a source save the news a tab sees already names the
        revision the state read it prompts will answer with, and the tab reads
        once. A state read passes the transaction it holds. News stamps the page
        once and takes a transaction only when the activation held for those
        stamps doesn't cover them, since otherwise activating would change nothing
        they name."""
        if page is None:
            files, sources = page_inputs.page_readings(self.page_dir)
            if (activation := held_activation(self.page_dir, *sources)) is not None:
                return activation, files
            with PageTransaction(self.page_dir) as page:
                return self._activated(page)
        activation = activate_source(self.page_dir, transaction=page)
        return activation, page_inputs.held_page_reading(self.page_dir)

    def other_pages(self) -> list[dict]:
        return presence_model.neighbor_reading(self.page_dir)

    @contextmanager
    def state_read(self):
        with PageTransaction(self.page_dir) as page:
            # The token is taken before the facts it names.
            activation, reading = self._activated(page)
            yield (
                read_page(
                    self.page_dir, page.events, layer_identity=self.layer_identity
                ),
                reading,
                activation.error,
            )

    def state_reading(self, reading: str, state: dict) -> str:
        return page_inputs.join_reading(
            reading, presence_model.presence_fingerprint(state)
        )


def _on_user_names(view: dict) -> list[str]:
    """The names of On Me's rows in the served `view`, in On Me's order, each fitted
    as a thread's title is (`thread.fit_title`); a row with no name yet has none
    here. A row in a thread is named by the thread's title, as the panel's card
    heads it (`onItemCard` in `panel/floating-panel.js`), since the prompt of a
    question asked in words is the message's whole Markdown; the card names an
    untitled thread by its opening words as drawn, which this leaves out. Any other
    row is named by its obligation's prompt, the name a widget's group declares."""
    records = {item["id"]: item for item in view["obligations"]}
    titles = {item["id"]: item["title"] for item in view["thread"]["threads"]}
    names = []
    for row in view["queues"]["on_user"]:
        record = records[row["id"]]
        name = fit_title(
            (
                record["prompt"]["text"]
                if record["thread"] is None
                else titles.get(record["thread"])
            )
            or ""
        )
        if name:
            names.append(name)
    return names


class PageStateService:
    """The state transaction every page route reads through.

    Activation, the reading token, and the projected state are taken under one
    page transaction. Nothing of another page enters it: the machine's other pages
    are their own authorities, read apart (`PageSource.other_pages`).
    """

    def __init__(
        self,
        page_dir: Path,
        *,
        source: PageSource | None = None,
        preview: dict | None = None,
        publication: dict | None = None,
    ):
        self.page_dir = page_dir
        self.source = source if source is not None else LivePage(page_dir)
        self.preview = preview
        self.publication = publication

    def page_state(self, view_revision: int | None = None) -> dict:
        with self.source.state_read() as (context, reading, source_error):
            served = served_page.read_served_page(
                context,
                preview=self.preview,
                publication=self.publication,
                source_error=source_error,
                view_revision=view_revision,
            ).state
            state = {
                "layer": served_page.served_layer_identity(context, view_revision),
                **served,
            }
        state["reading"] = self.source.state_reading(reading, state)
        return state

    def activity_row(self) -> tuple[dict, str, dict]:
        """Compact delivery output of the same transaction and fold as the page's status.

        The reading and live facts name the inputs the publisher keeps, so a
        concurrent writer invalidates this publication on its next look. Owed updates
        and reply bodies stay in the page's projection; the row carries their counts,
        never their copies.
        The user's counts are the active view's, as the Leaf panel's marks count
        them: its On Me list, and its threads by `thread_counts`. Beside On Me's
        count it carries the names of its rows (`_on_user_names`), which Leaf's
        Claude Code band shows.
        """
        with self.source.state_read() as (context, reading, _source_error):
            work = context.work
            projected = served_browser.project_browser_state(context)
            view = (
                projected[0]["views"][str(context.active["revision"])]
                if projected is not None and context.active is not None
                else None
            )
            threads = view["thread"]["threads"] if view is not None else []
            title = (
                context.revision(context.active["revision"]).document.authoring.title
                if context.active is not None
                else ""
            )
            row = {
                "title": title or self.page_dir.name,
                "session_cwd": context.presence["session_cwd"],
                "activity": compact_activity(work.activity),
                "on_user": len(view["queues"]["on_user"]) if view is not None else 0,
                "on_user_names": _on_user_names(view) if view is not None else [],
                "threads": thread_counts(threads),
            }
            live = {key: context.presence[key] for key in presence_model.LIVE_FACTS}
        return row, reading, live

    def page_comparison(
        self, revision: int, through_seq: int, shown: int | None = None
    ) -> dict:
        """The `/api/view` answer: what a comparison with `revision` folds, its
        document at the log boundary (`document.browser_document`), and, where the tab
        compares it with the revision `shown`, the user's messages that waited while
        the version `shown` was saved (`provenance.saved_after`)."""
        with self.source.state_read() as (context, _reading, _source_error):
            if context.active is None:
                raise ValueError(missing_revision(self.page_dir))
            if revision not in context.revisions:
                raise ValueError(f"unknown view revision r{revision}")
            read = context.through(through_seq)
            page = page_reading(
                read.revision(revision),
                read.events,
                revision,
                revisions=read.revisions,
                revision_reader=read.revision,
            )
            waited = (
                None
                if shown is None
                else saved_after(
                    EventFacts(self.page_dir, read.events, read.registry),
                    read.revision,
                    revision_places(read.events),
                    read.revisions,
                    {version["revision"] for version in read.versions},
                    revision,
                    shown,
                )
            )
        return {"document": browser_document(page), "saved_after": waited}
