"""HTTP document delivery, revision execution addressing, and static/file responses.

Owns how an HTTP host addresses and composes a page's immutable documents, resolves
revision resource namespaces (`assets_path`), builds file/resource responses, and
serves files beside a bound file. The website's build shares `page_delivery` for
its published pages (`leaf_website.live_shell`).
"""

import mimetypes
from collections.abc import Mapping
from dataclasses import replace
from functools import partial
from pathlib import Path

from starlette.datastructures import URL
from starlette.responses import FileResponse, Response

from leaf.base.files import revision_num
from leaf.base.locations import path_is_within
from leaf.base.page_memory import memo, once
from leaf.base.schema import BINARY_TYPES, CONTENT_TYPES
from leaf.base.state import page_key, state_home
from leaf.serving.revision_delivery import (
    Delivery,
    DeliveryAddress,
    compose_document,
    delivered_resource,
    json_script,
    layer_import_map,
    runtime_element,
    runtime_settings,
)
from leaf.serving.served_state.service import PageSource
from leaf.source.file_bindings import bound_paths
from leaf.source.revision_artifact import Resource, RevisionArtifact
from leaf.source.runtime_selection import (
    executing,
    execution_identity,
    named_execution,
    serving_runtime,
)

# A revision's resources and page media (`media.media_name`) are named by digests of
# their bytes, so a name never changes what it answers and the browser keeps one copy
# for every document that names it. Starlette's file answer ignores a validator, so
# `no-cache` here would fetch each whole on every load.
IMMUTABLE_CACHE_CONTROL = "private, max-age=31536000, immutable"


def scope_page_urls(value, page_root: str):
    """Address a state response's documents at a page root.

    A response carries revision and version addresses in their canonical,
    root-relative form; beneath a prefix they answer at the page root, as the live
    page's media does. A
    message's media is the browser's to address as it renders the message
    (`scopedMediaUrl` in records/page-markdown.js and records/thread/messages.js), since only its
    rendering tells a reference from words that spell one.
    """
    if not page_root:
        return value
    if isinstance(value, list):
        return [scope_page_urls(item, page_root) for item in value]
    if not isinstance(value, dict):
        return value
    scoped = {}
    for key, item in value.items():
        if (
            key == "url"
            and isinstance(item, str)
            and item.startswith(("/versions/", "/revisions/"))
        ):
            scoped[key] = page_root.rstrip("/") + item
        else:
            scoped[key] = scope_page_urls(item, page_root)
    return scoped


def assets_path(identity: str) -> str:
    """The path, below the page root, under which a page server answers the resources
    a revision's documents run. It is named by the identity of every byte served
    there (`runtime_selection.executing`), so revisions that differ only in their
    document share it, and a browser reuses what it fetched for one when it loads
    the next."""
    return f"/revisions/{identity}"


def assets_root(page_root: str, identity: str) -> str:
    """The page-root-prefixed resource namespace for one execution identity."""
    return page_root.rstrip("/") + assets_path(identity)


class _Executions:
    """What this process has learned of where a page's executions answer: a
    revision that executes under each identity it computed (`execution_for_revision`),
    and the identity the search for an address found for each revision it tried
    (`addressed_execution`)."""

    def __init__(self) -> None:
        self.revisions: dict[str, str] = {}
        self.searched: dict = {}


def execution_for_revision(page_dir: Path, source: PageSource, revision: int) -> str:
    """The identity `revision` executes under here, memoized for `addressed_execution`."""
    identity = execution_identity(source.artifact(revision))
    memo(page_dir, _Executions).revisions[identity] = source.revision_names[revision]
    return identity


def addressed_execution(
    page_dir: Path, source: PageSource, identity: str
) -> RevisionArtifact | None:
    """The execution whose resources answer at `identity` (`assets_path`), or None
    where no revision of the page executes under it here.

    Every revision executing under one identity serves the same bytes there.
    Serving a document records its revision under its identity (`execution_for_revision`),
    so the requests its load makes find it at once. An address this process hasn't
    served, such as one a tab from before a restart names, is searched for among
    the revisions, newest first. The search computes each revision's identity once
    however many requests ask at the same time (`page_memory.once`), and keeps it,
    so an address no revision answers costs one search in this process."""
    held = memo(page_dir, _Executions)
    names = source.revision_names
    if (
        (known := held.revisions.get(identity)) is not None
        and names.get(revision := revision_num(known)) == known
        and (executed := named_execution(source.artifact(revision), identity))
    ):
        return executed
    for revision in sorted(names, reverse=True):
        if once(
            held.searched,
            names[revision],
            partial(execution_for_revision, page_dir, source, revision),
        ) == identity and (
            executed := named_execution(source.artifact(revision), identity)
        ):
            return executed
    return None


def page_delivery(
    resources: Mapping[str, Resource],
    *,
    server_id: str,
    layer_id: str,
    release_id: str | None = None,
    page_root: str = "",
    asset_root: str | None = None,
    share_url: str | None = None,
    probe: str | None = None,
    runtime_identity: str | None = None,
    page: str | None = None,
) -> Delivery:
    """How an HTTP host delivers a page's document: supervised before anything loads.

    The document is addressed at `page_root` and `asset_root` (`DeliveryAddress`),
    and starts under the import map its layer modules resolve through and the runtime
    bootstrap with its server incarnation probe, so historical
    sources inherit the current delivery boundary without carrying delivery markup
    themselves. A keyed top-level page declares its share address here, including
    on a bare-URL reload. Disposable samples and public website documents have no
    such address. The website's build delivers published documents the same way
    (`leaf_website.live_shell`).

    `probe` is where a tab asks whether its source has moved on to another layer or
    release (`bootstrap.js`'s startup recovery, and for a layer `transport/server-client.js`'s
    `sourceMovedOn`), so its answer must name the layer or release a fresh document
    would start under. It defaults to the page's `/registry.json`, whose answer names
    its release. `runtime_identity` is the runtime a host without a release serves the
    document with (`runtime_selection`), which the tab holds every answer to. `page` is
    the page a host without a release serves at its address (`served_page`), which the
    tab's requests name.
    """
    assets = asset_root if asset_root is not None else page_root
    address = DeliveryAddress(page_root, assets)
    runtime = runtime_settings(
        resources["/runtime/bootstrap.js"].data.decode(),
        layer=layer_id,
        page_root=page_root,
        entry=address("/leaf.js"),
        probe=probe or address("/registry.json"),
        declared={
            "data-lf-server": server_id,
            "data-lf-release": release_id,
            "data-lf-share-url": share_url,
            "data-lf-runtime-identity": runtime_identity,
            "data-lf-page": page,
        },
    )
    return Delivery(
        address=address,
        import_map=layer_import_map(assets),
        runtime=runtime,
        page_root=page_root,
        # A served page draws the live chrome, the floating panel, over the page once
        # the runtime mounts (`html[data-lf-live]`); an export runs the runtime without
        # it.
        html_attributes={"data-lf-live": ""},
    )


def served_page(page_dir: Path) -> str:
    """The name a one-page server gives its page. A server's port passes to another
    page's server once it stops, so the address alone doesn't say which page a tab
    is on: the document carries this name, as what the browser keeps for the page
    starts with (`document_delivery`), and the tab's requests bring it back
    (`Leaf-Page`), so a server refuses a tab of the page its port served before
    (`http.PageEndpoint._answer`)."""
    return page_key(page_dir)[:16]


def document_delivery(
    artifact: RevisionArtifact,
    *,
    page_dir: Path,
    source: PageSource,
    server_id: str,
    release: str | None,
    page_root: str,
    asset_root: str,
    token: str | None,
    request_url: URL,
) -> Delivery:
    """Assemble the `Delivery` boundary for one served document on an HTTP host."""
    delivery = page_delivery(
        artifact.resources,
        server_id=server_id,
        layer_id=artifact.registry["$layer"]["identity"],
        release_id=release,
        page_root=page_root,
        asset_root=asset_root,
        probe=(page_root.rstrip("/") + "/registry.json" if release is None else None),
        runtime_identity=serving_runtime().identity if release is None else None,
        page=served_page(page_dir) if release is None else None,
        share_url=(
            str(
                request_url.replace(
                    path=f"{page_root}/", query=""
                ).include_query_params(t=token)
            )
            if token is not None
            else None
        ),
    )
    if release is not None:
        return delivery
    # Which page the document is, as the prefix of what the browser keeps for it
    # (prepaint.js). A release's path names its page under its host, and the page
    # directory names a local server's (`served_page`): by the address alone, Threads
    # listed a draft typed on another page a month before.
    scope = f"{served_page(page_dir)}{page_root}/"
    # The drafts the user is writing arrive with the document, so a box opens on
    # its words before any look (`runtime/records/drafts.js`). A release's document may be
    # the edge's, which its visitors share, so there they arrive with the first look.
    drafts = runtime_element(
        "script",
        {"type": "application/json", "id": "lf-drafts"},
        json_script(source.drafts()),
    )
    return replace(
        delivery,
        head=delivery.head + drafts,
        html_attributes={**delivery.html_attributes, "data-lf-page-scope": scope},
    )


def resource_response(resource: Resource) -> Response:
    """Starlette streams backing files and owns their HEAD and range requests.

    An in-memory preview capture is already materialized and answers in full;
    HTTP permits ignoring Range. No second range parser lives beside Starlette's.
    """
    ctype = resource.mime
    if ctype not in BINARY_TYPES:
        ctype += "; charset=utf-8"
    if isinstance(resource.content, Path):
        return FileResponse(resource.content, media_type=ctype)
    return Response(resource.content, status_code=200, headers={"Content-Type": ctype})


def compose_served_document(
    artifact: RevisionArtifact,
    revision: int,
    version: int | None,
    delivery: Delivery,
) -> Response:
    """Serve one executing immutable document under `delivery`."""
    projected = compose_document(
        artifact.html.decode("utf-8"),
        revision,
        version,
        executable=artifact.executable,
        resources=artifact.resources,
        registry=artifact.registry,
        delivery=delivery,
    )
    return Response(
        projected.encode(),
        status_code=200,
        headers={
            "Content-Type": "text/html; charset=utf-8",
            "Leaf-Document": str(revision),
        },
    )


def revision_resource_response(
    artifact: RevisionArtifact,
    logical: str,
    *,
    page_root: str,
    asset_root: str,
) -> tuple[Response | None, str]:
    """One resource of a revision as its documents run it, addressed at `asset_root`
    (`runtime_selection.executing`), paired with the identity of the layer it runs
    under."""
    artifact = executing(artifact)
    identity = artifact.registry["$layer"]["identity"]
    resource = delivered_resource(
        artifact, logical, DeliveryAddress(page_root, asset_root)
    )
    return (None if resource is None else resource_response(resource)), identity


def serve_file_beside(
    page_dir: Path, binding: str, name: str, *, keyed: bool
) -> Response | None:
    """A file the bound file `binding` names by a path from its folder, as a README
    names its pictures (`boundFile(binding).beside`). Code the page runs reads any
    file the user can this way, through the page's key, so a sample's capability
    and the website's container answer none. The maintainer chose to state that
    reach (extending-leaf.md, "Coordination and server commands") over bounding it at the
    repository holding the bound file, which one more check would do. Leaf's own
    state stays unread, since it holds each page's connection credentials, which a
    page's scripts never receive (http_connections.py). Text answers as plain
    text, so a linked file shows rather than downloads, and every answer is
    sandboxed, so an SVG a README names, opened on its own, runs no script as the
    page."""
    bound = bound_paths(page_dir).get(binding) if keyed else None
    file = bound.parent / name if bound else None
    if file is None or not file.is_file() or path_is_within(file, state_home()):
        return None
    media = (
        CONTENT_TYPES.get(file.suffix.lower())
        or mimetypes.guess_type(file.name)[0]
        or "text/plain"
    )
    response = resource_response(
        Resource(file, "text/plain" if media.startswith("text/") else media)
    )
    response.headers["Content-Security-Policy"] = "sandbox"
    return response
