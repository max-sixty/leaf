"""One frozen input for browser validation and export previews."""

from __future__ import annotations

import copy
import hashlib
import time
from collections.abc import Generator
from contextlib import contextmanager, nullcontext
from dataclasses import dataclass, field, replace
from pathlib import Path

from leaf.agents.presence import presence, presence_fingerprint
from leaf.base.files import (
    document_descriptor,
    list_revisions,
    revision_names,
    version_descriptors,
)
from leaf.base.state import now_iso
from leaf.records.transaction import PageTransaction
from leaf.serving.drafts import no_drafts
from leaf.serving.served_state.context import PageRead
from leaf.source.data import read_data
from leaf.source.data_contracts import resource_urls
from leaf.source.layer import served_layer
from leaf.source.page_inputs import join_reading
from leaf.source.reading import SourceReading
from leaf.source.revision_artifact import (
    Resource,
    RevisionArtifact,
    artifact_name,
    capture_artifact,
    capture_local_resource,
    read_artifact,
    read_revision,
)
from leaf.source.runtime_selection import executing
from leaf.source.structure import SourceDocument
from leaf.source.vocabulary import read_page_registry


@dataclass(frozen=True, slots=True)
class PageSnapshot:
    """The exact page facts an ephemeral browser server may expose.

    The log, the stored data, the page's presence and the list of its revisions are
    frozen at capture, beside the candidate the snapshot shows and the layer it is
    served under. A stored revision on that list is read only when a request asks
    for it, so a snapshot costs the revisions its server is asked for rather than
    the page's whole history. It is read through the page's held readings, as the
    live page reads it (`LivePage`): its own files never change once it is listed
    (`revision_artifact`), and it is read under the layer the page's package copies
    hold then. Declared data media is frozen beside its current value; it never
    changes an immutable authored revision's artifact."""

    context: PageRead
    page_dir: Path
    # The candidate as it executes (`runtime_selection.executing`), so replacing a
    # package copy changes none of the bytes the snapshot serves for it.
    candidate: RevisionArtifact
    data_resources: dict[str, Resource]
    revision_names: dict[int, str]
    reading: str
    source_error: str | None = None
    # The drafts its taker froze with it. A browser check or an export is no reading
    # of what the user is writing, so it holds none; leaf.page's saved answers hold
    # those its replacement container restores (`leaf_website.storage`).
    frozen_drafts: dict = field(default_factory=no_drafts)

    # A capture answers what a page server asks of its page
    # (`served_state.service.PageSource`), from what it froze, and takes no writes.
    writable = False

    def through(self, sequence: int) -> PageSnapshot:
        """This snapshot served as the page stood once event `sequence` was appended
        (`PageRead.through`)."""
        return replace(self, context=self.context.through(sequence))

    def active_revision(self) -> int:
        assert self.context.active is not None
        return self.context.active["revision"]

    def artifact(self, revision: int) -> RevisionArtifact:
        if revision == self.active_revision():
            return self.candidate
        return read_artifact(self.page_dir, revision)

    def revision(self, revision: int) -> SourceReading:
        return self.context.revision(revision)

    def events(self) -> list[dict]:
        return list(self.context.events)

    def published_versions(self, events: list[dict]) -> set[int]:
        return {item["version"] for item in self.context.versions}

    def served_document(self) -> tuple[RevisionArtifact, int, int | None]:
        active = self.context.active
        assert active is not None
        return self.candidate, active["revision"], active["version"]

    def sample_inputs(self, revision: int) -> tuple[RevisionArtifact, list, dict]:
        return self.artifact(revision), list(self.context.events), self.context.data

    def news(self) -> str:
        return self.reading

    def drafts(self) -> dict:
        return self.frozen_drafts

    def other_pages(self) -> list[dict]:
        # A capture shows its page alone: what it reads is the page's, frozen.
        return []

    @contextmanager
    def state_read(self) -> Generator[tuple[PageRead, str, str | None]]:
        yield self.context, self.reading, self.source_error

    def state_reading(self, reading: str, state: dict) -> str:
        # A frozen reading cannot advance on its clock. Refresh is driven by
        # a successor publication, never a deadline within this same input.
        state["activity"]["next_transition_at"] = None
        return reading


def capture_page_snapshot(
    page_dir: Path,
    document: SourceDocument,
    revision: int,
    *,
    url: str,
    artifact: RevisionArtifact | None = None,
    transaction: PageTransaction | None = None,
    process: bool = True,
    log: list[dict] | None = None,
    data: dict | None = None,
) -> PageSnapshot:
    """Freeze a candidate and every page authority it is projected against.

    The log, the list of revisions it can name, the stored data and the page's
    presence are read together under the page's append lease, which every gesture
    waits for. A host publishing from an existing transition lends its held
    transaction. Other callers take the lease for those reads alone, so a capture
    holds up a gesture only while it reads them (root `AGENTS.md`,
    "Responsiveness"). The capture executes the candidate before it takes the lease,
    since that reads nothing of the log. It reads no other revision: the snapshot
    reads each one its server is asked for (`PageSnapshot`).

    `log` and `data` are the part of the page's log and stored data to freeze in
    place of all of them, which every reading of the capture folds from
    (`exporting`, `render_gate.messages`).
    """
    if artifact is not None and artifact.html != document.data:
        raise ValueError("preview artifact does not contain the checked document")
    # The server delivering the snapshot supplies its runtime and this Leaf's
    # probes beside it (`runtime_selection`), so the probes call the runtime
    # they were written against, whichever Leaf captured the revision.
    selected = executing(artifact or _artifact_of(page_dir, document, revision))
    registry = copy.deepcopy(selected.registry)
    with (
        nullcontext(transaction)
        if transaction is not None
        else PageTransaction(page_dir) as page
    ):
        events = tuple(copy.deepcopy(page.events if log is None else log))
        names = revision_names(page_dir)
        versions = tuple(copy.deepcopy(version_descriptors(list(events), names)))
        data = read_data(page_dir, registry) if data is None else data
        present = presence(page_dir, list(events), process=process)
        observed_at = now_iso()
        taken = time.time()
    # External data remains current even in a historical document. Its media
    # belongs to this frozen reading, not the immutable authored revision.
    data_urls = {
        url
        for source in data["sources"].values()
        if "value" in source
        for url in resource_urls(
            source["value"], registry["$data"]["contracts"][source["contract"]]
        )
        if url.startswith("/media/")
    }
    data_resources = {
        url: capture_local_resource(page_dir, url) for url in sorted(data_urls)
    }
    layer = served_layer(registry["$layer"], page_dir)
    # The candidate is its stored revision's held reading where that holds it, and
    # otherwise the checked document under its capture's vocabulary.
    stored = read_revision(page_dir, revision) if revision in names else None
    if stored is not None and stored.digest == selected.digest:
        shown, activated_at = stored, stored.activated_at
    else:
        shown, activated_at = SourceReading(document, selected.registry), observed_at
    snapshot_active = document_descriptor(
        revision,
        list(events),
        url=url,
        executable=selected.executable,
        activated_at=activated_at,
    )
    files_reading = hashlib.sha256(
        repr(
            (
                document.digest,
                events[-1]["seq"] if events else 0,
                data["version"],
                layer["fingerprint"],
                versions,
            )
        ).encode()
    ).hexdigest()[:16]
    return PageSnapshot(
        context=PageRead(
            active=snapshot_active,
            events=list(events),
            revisions=frozenset({*names, revision}),
            revision=lambda number: (
                shown if number == revision else read_revision(page_dir, number)
            ),
            registry=registry,
            stored_layer=lambda: layer,
            serve_layer=lambda metadata: served_layer(metadata, page_dir),
            stored_data=lambda: data,
            bound_files=dict,
            versions=versions,
            presence=copy.deepcopy(present),
            now=observed_at,
            taken=taken,
        ),
        page_dir=page_dir,
        candidate=selected,
        data_resources=data_resources,
        revision_names={**names, revision: artifact_name(revision, selected) + ".html"},
        reading=join_reading(files_reading, presence_fingerprint(present)),
    )


def _artifact_of(
    page_dir: Path, document: SourceDocument, revision: int
) -> RevisionArtifact:
    """`revision`'s stored artifact where it holds `document`, or else `document`
    captured under the page's current layer."""
    if revision in list_revisions(page_dir):
        stored = read_artifact(page_dir, revision)
        if stored.html == document.data:
            return stored
    page_registry = read_page_registry(page_dir)
    if page_registry is None:
        raise ValueError(f"no registry.json in {page_dir}; run `leaf page init` first")
    return capture_artifact(
        page_dir,
        document,
        page_registry.registry,
        declaration_sources=page_registry.declaration_sources,
        widget_sources=page_registry.widget_sources,
    )
