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
    revision_names,
    stamped_version,
    stamped_versions,
)
from leaf.base.page_listings import compact_activity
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
from leaf.serving.served_state.thread import thread_counts, unread_open_threads
from leaf.source import page_inputs
from leaf.source.data import read_data
from leaf.source.layer import running_leaf
from leaf.source.passages import collapse
from leaf.source.reading import SourceReading
from leaf.source.revision_artifact import (
    Resource,
    RevisionArtifact,
    read_artifact,
    read_revision,
    revision_written,
)
from leaf.source.runtime_selection import executing
from leaf.source.vocabulary import page_layer


class PageSource(Protocol):
    """What a page server reads about its page."""

    # Whether the page takes writes: file saves, reader snapshots, events and media.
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

    def layer(self, revision: int | None) -> dict:
        """The `$layer` a document of `revision` is delivered with, or the page's own
        before it has a revision, as this server composes it for the answer at hand
        (`vocabulary.page_layer`)."""

    def events(self) -> list[dict]: ...
    def stamped_versions(self, events: list[dict]) -> set[int]: ...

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

    def __init__(self, page_dir: Path) -> None:
        self.page_dir = page_dir

    @property
    def revision_names(self) -> dict[int, str]:
        return revision_names(self.page_dir)

    def active_revision(self) -> int | None:
        return latest_revision(self.page_dir)

    def artifact(self, revision: int) -> RevisionArtifact:
        return read_artifact(self.page_dir, revision)

    def revision(self, revision: int) -> SourceReading:
        return read_revision(self.page_dir, revision)

    def layer(self, revision: int | None) -> dict:
        return page_layer(self.page_dir, revision)

    def events(self) -> list[dict]:
        return read_events(self.page_dir)

    def stamped_versions(self, events: list[dict]) -> set[int]:
        return set(stamped_versions(self.page_dir, events))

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
            # The data read in the vocabulary the sample's child runs
            # (`samples.Samples.create`).
            registry = executing(artifact).registry
            return artifact, page.events, read_data(self.page_dir, registry)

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
            context = read_page(self.page_dir, page.events)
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
                    revision_written(self.page_dir),
                )
                else None
            )
            yield context, reading, source_error

    def state_reading(self, reading: str, state: dict) -> str:
        return page_inputs.join_reading(
            reading, presence_model.presence_fingerprint(state)
        )


def _on_user_items(view: dict) -> list[dict]:
    """On Me's rows in the served `view`, in On Me's order
    (`page_listings.PAGE_LISTING` owns the item shape). A row in a thread takes its
    thread's title (null while untitled), as the panel's card heads it
    (`onListItemProps` in `panel/on-list-controller.js`),
    never the Markdown it was asked in; any other row takes its record's prompt. Each
    names its record's source kind, which says what asks or opened it."""
    records = {item["id"]: item for item in (*view["questions"], *view["tasks"])}
    titles = {item["id"]: item["title"] for item in view["thread"]["threads"]}
    items = []
    for row in view["on_lists"]["on_user"]:
        record = records[row["id"]]
        thread_id = record["thread"]
        name = record["prompt"]["text"] if thread_id is None else titles.get(thread_id)
        items.append(
            {
                "id": record["id"],
                "kind": record["source"]["kind"],
                "title": collapse(name) if name else None,
                "target": record["prompt"]["target"],
                "thread": thread_id,
            }
        )
    return items


def _unread_threads(threads: list[dict]) -> list[dict]:
    """Open threads holding words the user hasn't read (`unread_open_threads`),
    each carrying its id and collapsed title when titled, so neighbors can
    deep-link into `?thread=<id>` without carrying message bodies, and the id of
    its first message the user hasn't read (`first_unread`). That id stays while
    later messages join the unread ones, and a message after the user reads the
    thread brings a new one, so a neighbor can tell new words arriving from the
    same words still unread."""
    return [
        {
            "id": thread["id"],
            "title": collapse(thread["title"]) if thread["title"] else None,
            "first_unread": next(iter(thread["unread"])),
        }
        for thread in unread_open_threads(threads)
    ]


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
            # The layer the shown revision runs under, or the page's before a
            # revision exists, and the Leaf that composes it to serve the page.
            shown = (
                None
                if context.active is None
                else view_revision
                if view_revision is not None
                else context.active["revision"]
            )
            state = {
                "layer": {**self.source.layer(shown), "producer": running_leaf()},
                **served,
            }
        state["reading"] = self.source.state_reading(reading, state)
        return state

    def page_listing(self) -> tuple[dict, str, dict]:
        """Compact delivery output of the same transaction and fold as the page's status.

        The reading and live facts name the inputs the publisher keeps, so a
        concurrent writer invalidates this publication on its next look. The answers
        owed and reply bodies stay in the page's projection; the listing carries their
        counts, never their copies.
        The user's lists are the active view's, as the floating panel counts them:
        its On Me rows (`_on_user_items`), its thread counts (`thread_counts`),
        and its open unread thread headers (`_unread_threads`), which neighbors
        and Leaf's Claude Code band show. A developer preview (`preview`) publishes
        no On Me rows here: what its On Me holds, such as its fixture's questions
        or ones its author asks while trying it, is test material that waits on
        nobody. Its own panel still lists them.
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
            listing = {
                "title": title or self.page_dir.name,
                "session_cwd": context.presence["session_cwd"],
                "agent": context.presence["agent"],
                "activity": compact_activity(work.activity),
                "on_user_items": _on_user_items(on_me) if on_me is not None else [],
                "threads": thread_counts(threads),
                "unread_threads": _unread_threads(threads),
            }
            live = {key: context.presence[key] for key in presence_model.LIVE_FACTS}
        return listing, reading, live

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
