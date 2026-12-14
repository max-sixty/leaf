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
from leaf.records.activity import source_handed_over
from leaf.records.revisioning import activate_source
from leaf.records.transaction import PageTransaction
from leaf.serving.drafts import read_drafts
from leaf.serving.served_state import browser as served_browser
from leaf.serving.served_state import page as served_page
from leaf.serving.served_state.context import PageRead, read_page
from leaf.serving.served_state.document import browser_document
from leaf.serving.served_state.thread import thread_counts
from leaf.source import page_inputs
from leaf.source.data import read_data
from leaf.source.passages import collapse
from leaf.source.reading import SourceReading
from leaf.source.revision_artifact import (
    Resource,
    RevisionArtifact,
    read_artifact,
    read_revision,
    version_written,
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
        """The page's own reading, which a visible tab polls (`http_routes.news_route`)."""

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
        activation met once handed over (`activity.source_handed_over`)."""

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
        """The token naming the page's current reading, as the page's files stand.

        A look never takes the log's lease, which the page's transaction holds, so
        it never waits for another reader or writer of the page. A state read holds
        the transaction while it reads the whole log, which takes seconds on a large
        page. A look that waited that long would tell the tab the server had gone
        (`NEWS_TIMEOUT_MS` in `state-feed.ts`), and the tab would end its read and
        ask again while the server, which can't cancel a read, still worked on the
        first one.

        So the news activates nothing. A saved source moves the news by its own
        stamp. The state read that the news prompts activates the source and
        answers with the reading after the activation, and the next look names the
        same reading. A look that lands in the middle of a write, such as an append
        or a publication, can name stamps the page never settled at
        (`page_inputs.page_reading`), which costs the tab one more state read."""
        files = page_inputs.unleased_page_reading(self.page_dir)
        return page_inputs.join_reading(
            files, presence_model.presence_reading(self.page_dir, files)
        )

    def other_pages(self) -> list[dict]:
        return presence_model.neighbor_reading(self.page_dir)

    @contextmanager
    def state_read(self):
        with PageTransaction(self.page_dir) as page:
            # Activate, then take the token, then read the facts it names, in the
            # order `PageEndpoint.page_state` explains.
            activation = activate_source(self.page_dir, transaction=page)
            reading = page_inputs.unleased_page_reading(self.page_dir)
            context = read_page(
                self.page_dir, page.events, layer_identity=self.layer_identity
            )
            # Valid saves activate live immediately; a failing save keeps the last
            # valid revision live and surfaces `source_error` only once handed over
            # (`activity.source_handed_over`), the same boundary `HandoverPass` waits
            # on, so mid-turn multi-edit tears don't flash an error in the browser.
            source_error = (
                activation.error
                if activation.error is not None
                and source_handed_over(
                    context.presence,
                    context.work.turn,
                    version_written(self.page_dir),
                )
                else None
            )
            yield context, reading, source_error

    def state_reading(self, reading: str, state: dict) -> str:
        return page_inputs.join_reading(
            reading, presence_model.presence_fingerprint(state)
        )


def _on_user_names(view: dict) -> list[str]:
    """The names of On Me's rows in the served `view`, in On Me's order, each whole on
    one line, since only the surface drawing it knows its width; a row with no name yet
    has none here. A row in a thread is named by the thread's title, as the panel's card
    heads it (`queueItemProps` in `panel/queue-controller.js`), since the prompt of a
    question asked in words is the message's whole Markdown; the card names an
    untitled thread by its opening words as drawn, which this leaves out. Any other
    row is named by its obligation's prompt, the name a widget's group declares."""
    records = {item["id"]: item for item in view["obligations"]}
    titles = {item["id"]: item["title"] for item in view["thread"]["threads"]}
    names = []
    for row in view["queues"]["on_user"]:
        record = records[row["id"]]
        name = (
            record["prompt"]["text"]
            if record["thread"] is None
            else titles.get(record["thread"])
        )
        if name:
            names.append(collapse(name))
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
                include_history=True,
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
        Claude Code band shows. A developer preview (`preview`) counts no On Me
        here: what its On Me holds, such as its fixture's questions or ones its author
        asks while trying it, is test material that waits on nobody. Its own panel
        still lists them.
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
            on_me = view if self.preview is None else None
            row = {
                "title": title or self.page_dir.name,
                "session_cwd": context.presence["session_cwd"],
                "activity": compact_activity(work.activity),
                "on_user": len(on_me["queues"]["on_user"]) if on_me is not None else 0,
                "on_user_names": _on_user_names(on_me) if on_me is not None else [],
                "threads": thread_counts(threads),
            }
            live = {key: context.presence[key] for key in presence_model.LIVE_FACTS}
        return row, reading, live

    def page_comparison(self, revision: int, through_seq: int) -> dict:
        """The `/api/view` answer: what a comparison with `revision` folds, its
        document at the log boundary (`document.browser_document`)."""
        with self.source.state_read() as (context, _reading, _source_error):
            if context.active is None:
                raise ValueError(missing_revision(self.page_dir))
            if revision not in context.revisions:
                raise ValueError(f"unknown view revision r{revision}")
            read = context.through(through_seq)
            page = page_reading(read.revision(revision), read.events, revision)
        return {"document": browser_document(page)}
