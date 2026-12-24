"""Materialize the immutable HTTP half of a live Leaf page.

Every document selects its captured registry, layer, and authored resources, and
runs the publishing Leaf's runtime (`runtime_selection`), which each revision's
tree holds beside them: a release names the runtime it was built with, so its
addresses never need the runtime's identity. Revision resource trees share the same
logical URLs as HTTP delivery, including the widget aliases the revision's
vocabulary names (`RevisionArtifact.widget_aliases`). Mutable candidate inputs never
participate in publishing. Content-addressed media is written
at the page root, where every document, message, and card addresses it.
"""

from collections.abc import Mapping
from dataclasses import replace
from pathlib import Path

from leaf.base.event_reader import read_events
from leaf.base.files import (
    latest_revision,
    list_revisions,
    revision_name,
    version_name,
    version_revisions,
)
from leaf.base.schema import MEDIA_DIR, SERVED_PATH
from leaf.serving.http_assets import page_delivery
from leaf.serving.revision_delivery import (
    DeliveryAddress,
    compose_document,
    delivered_resource,
)
from leaf.source.revision_artifact import read_artifact
from leaf.source.runtime_selection import executing


def write_live_shell(
    page_dir: Path,
    destination: Path,
    *,
    readings: Mapping[int, Mapping],
    page_root: str = "",
    server_id: str = "published",
    release_id: str | None = None,
    asset_root: str | None = None,
    head: str = "",
) -> None:
    """Write live documents and browser assets without copying session state.

    The runtime and its API routes remain unchanged. Whatever serves this derived
    tree stamps `Leaf-Layer` and `Leaf-Release` on its page routes and released
    assets, as the Worker's `stampDelivery` does, since the runtime's startup and
    layer probes read the delivery identity from those headers alone. `head` is the
    host's own metadata in each document (`Delivery.head`).

    Each revision's documents carry its reading in `readings` as the tab's first state
    answer (`Delivery.answer`), with no headers: whatever serves the tree gives the
    answer as it gives that revision's state, stamping its delivery dates and the
    headers it puts on a state answer, as the Worker does (`deliverDocumentAnswer` in
    `worker/src/storage.ts`).
    """
    events = read_events(page_dir)
    active = latest_revision(page_dir)
    if active is None:
        raise ValueError(f"{page_dir} has no active revision")
    versions = version_revisions(events)
    reverse_versions = {revision: version for version, revision in versions.items()}

    def write(relative: Path, body: bytes) -> None:
        target = destination / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists():
            raise ValueError(f"live shell path already exists: {target}")
        target.write_bytes(body)

    documents = {}
    for revision in list_revisions(page_dir):
        artifact = executing(read_artifact(page_dir, revision))
        relative_root = Path("revisions") / revision_name(page_dir, revision)
        root = asset_root if asset_root is not None else page_root
        revision_root = root.rstrip("/") + "/" + relative_root.as_posix()
        version = reverse_versions.get(revision)
        delivery = page_delivery(
            artifact.resources,
            server_id=server_id,
            layer_id=artifact.registry["$layer"]["identity"],
            release_id=release_id,
            page_root=page_root,
            asset_root=revision_root,
            marks=artifact.marks,
        )
        documents[revision] = compose_document(
            artifact.html.decode("utf-8"),
            revision,
            version,
            executable=artifact.executable,
            resources=artifact.resources,
            registry=artifact.registry,
            delivery=replace(
                delivery,
                head=head,
                answer={"status": 200, "headers": {}, "body": readings[revision]},
            ),
        ).encode()
        address = DeliveryAddress(page_root, revision_root)
        for logical in sorted(
            artifact.resources.keys() | artifact.widget_aliases.keys()
        ):
            resource = delivered_resource(artifact, logical, address)
            assert resource is not None
            write(relative_root / logical.lstrip("/"), resource.data)

    write(Path("index.html"), documents[active])
    for version, revision in versions.items():
        write(Path("versions") / version_name(version), documents[revision])
    for revision in list_revisions(page_dir):
        write(
            Path("revisions") / f"{revision_name(page_dir, revision)}.html",
            documents[revision],
        )

    for file in sorted((page_dir / MEDIA_DIR).rglob("*")):
        relative = file.relative_to(page_dir)
        if file.is_file() and SERVED_PATH.fullmatch(f"/{relative.as_posix()}"):
            write(relative, file.read_bytes())
