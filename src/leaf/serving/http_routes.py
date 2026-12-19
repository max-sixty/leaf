"""GET and POST route dispatch, write gates, and API handlers for a served page.

`http.py` owns the per-request endpoint lifecycle, authorization, and fault
boundary; this module owns what each page route reads and mutates once a request
passes that boundary, and the ordered gates each POST route runs before its handler.
"""

import functools
import re
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

from starlette.requests import Request
from starlette.responses import Response

from leaf.agents.presence import PRESENCE_CACHE_S, pages_reading
from leaf.base.files import (
    missing_revision,
    revision_num,
    stamped_version,
    version_num,
    version_revisions,
)
from leaf.base.findings import Rejected
from leaf.base.locations import path_is_within
from leaf.base.page_listings import PAGE_LISTINGS_DIR
from leaf.base.schema import CONTENT_TYPES, MEDIA_DIR, REVISION_NAME, SERVED_PATH
from leaf.base.state import state_home
from leaf.log.file_changes import FileChanges
from leaf.log.observation_log import admit_batch, append_observations, client_records
from leaf.serving import event_endpoint
from leaf.serving.drafts import write_draft
from leaf.serving.http_assets import (
    IMMUTABLE_CACHE_CONTROL,
    addressed_execution,
    assets_root,
    resource_response,
    scope_page_urls,
    serve_file_beside,
)
from leaf.serving.http_security import parse_posted_json, parse_uploaded_media
from leaf.serving.media import MediaUploadError, store_uploaded_media
from leaf.serving.reader import observe_reader
from leaf.serving.revision_delivery import DeliveryAddress, deliver_resource
from leaf.serving.samples import Samples
from leaf.serving.served_state.service import PageSource, PageStateService
from leaf.source.file_bindings import (
    FileBindingError,
    StaleFileError,
    read_file,
    save_file,
)
from leaf.source.revision_artifact import Resource, RevisionArtifact
from leaf.source.runtime_selection import executing, serving_runtime


class EventServer(Protocol):
    """The server surface routes reach: the hook `accept_event_route` nudges once a
    browser event lands, and whether the server has begun to stop, which ends a
    wait on the list of other pages (`pages_route`)."""

    on_admitted: Callable[[], None] | None

    @property
    def stopping(self) -> bool: ...


class RouteEndpoint(Protocol):
    """The per-request endpoint surface page routes read, update, and answer through."""

    request: Request
    server: EventServer
    path: str
    query: dict[str, list[str]]
    page_dir: Path
    page_root: str
    release: str | None
    keyed: bool
    posted: Any
    posted_error: str | None
    response_layer: str
    layer_revision: int | None
    housekeeping: bool

    @property
    def headers(self) -> Mapping[str, str]: ...

    @property
    def source(self) -> PageSource: ...

    @property
    def samples(self) -> Samples: ...

    @property
    def parent(self) -> "RouteEndpoint | None": ...

    def interaction_owner(self) -> "RouteEndpoint": ...
    def state_service(self) -> PageStateService: ...
    def page_state(self, view_revision: int | None = None) -> dict: ...
    def sent(self, state: dict) -> dict: ...
    def serve_document(
        self, artifact: RevisionArtifact, revision: int, version: int | None
    ) -> Response: ...
    def revision_resource(
        self, artifact: RevisionArtifact, logical: str, root: str
    ) -> Response | None: ...
    def sample_asset_root(self, revision: int) -> str | None: ...
    def content(self, status: int, ctype: str, body: bytes) -> Response: ...
    def json(self, obj: Any, status: int = 200) -> Response: ...
    def json_body(self, obj: Any, status: int = 200) -> Response: ...
    def not_found(self) -> Response: ...
    def refuse(self, error: str, status: int = 400) -> Response: ...


@dataclass(frozen=True)
class PostRoute:
    """One POST route: the gates it passes in order, then the handler that answers.

    A gate returns the refusal that answers the request, or None to pass it on; the
    handler takes what the route's path pattern captured. `decode` reads the
    request as an uploaded image or a JSON object before the first gate.
    A route with `events` refuses and faults in the event door's shape, which
    names the attempt (`event_endpoint`)."""

    handler: Callable[..., Response]
    gates: tuple[Callable[[RouteEndpoint], Response | None], ...] = ()
    decode: Callable[[bytes | None], tuple[Any, str | None]] = parse_posted_json
    events: bool = False

    def answer(self, endpoint: RouteEndpoint, arguments: dict[str, str]) -> Response:
        for gate in self.gates:
            if (refusal := gate(endpoint)) is not None:
                return refusal
        return self.handler(endpoint, **arguments)


def _query_int(raw: str, name: str, minimum: int) -> int:
    """One integer a request named, refused in the caller's own words."""
    bound = "positive" if minimum == 1 else "non-negative"
    try:
        value = int(raw)
    except (TypeError, ValueError) as error:
        raise ValueError(f"{name} must be a {bound} integer") from error
    if value < minimum:
        raise ValueError(f"{name} must be a {bound} integer")
    return value


def requested_view_revision(
    query: Mapping[str, list[str]], headers: Mapping[str, str]
) -> int | None:
    """The view revision named by query or `Leaf-View-Revision`, or None."""
    values = query.get("revision")
    raw = (values[-1] if values else None) or headers.get("Leaf-View-Revision")
    if not raw:
        return None
    return _query_int(raw, "view revision", 1)


def named_revision(
    query: Mapping[str, list[str]],
    headers: Mapping[str, str],
    source: PageSource,
) -> int | None:
    """The revision the tab reads: the one it names, or the active one when it
    names none. None before the page has a revision; ValueError for a malformed
    revision or one the page lacks."""
    revision = requested_view_revision(query, headers)
    if revision is None:
        return source.active_revision()
    if revision not in source.revision_names:
        raise ValueError(f"unknown view revision r{revision}")
    return revision


def revision_layer(source: PageSource, revision: int | None) -> str:
    """The layer identity a tab reading `revision` speaks: that revision's layer's
    as this server composes it now, or the page's own layer's when there is no
    revision (`PageSource.layer`).

    A tab whose page was re-initialized with another selection under it still holds
    a revision of the older layer, and can read an answer that carries nothing
    newer, such as a freshness token, in that layer. The newer layer reaches it as a
    revision whose executable changed, which the tab installs once the user is not
    in the middle of something (`features/version.js`). Named in the page's newer
    layer, the same answer would be refused and reload the tab at once
    (`transport/server-client.js`), as an answer is once a package the tab's
    revision selects is installed anew."""
    return source.layer(revision)["identity"]


def _requested_view_sequence(query: Mapping[str, list[str]]) -> int:
    values = query.get("through_seq")
    raw = values[-1] if values else None
    if not raw:
        raise ValueError("view sequence is required")
    return _query_int(raw, "view sequence", 0)


def child_interaction_page(page_root: str, owner_root: str) -> str:
    """The child identity relative to the durable diagnostic owner."""
    return page_root[len(owner_root) :]


def _other_pages(endpoint: RouteEndpoint) -> list[dict]:
    # Live samples answer with wildcard CORS under a scoped capability URL,
    # so they must not expose other live local pages or their host-key URLs.
    return [] if endpoint.parent is not None else endpoint.source.other_pages()


def news_route(endpoint: RouteEndpoint) -> Response:
    """A finite reading of what a visible page is watching: the page's own files
    and presence (`reading`), and the store and version of the user's drafts.

    The browser compares each cheap token with the one it has in hand, and asks
    `/api/state` only when the page's own reading differs. Each request releases its
    HTTP slot, so live child pages cannot hold the origin's connections away from
    modules, updates or revisions. Presence caches its process and lease
    observations; page files are read anew, including external data and authored
    dependencies. A look never waits for the page's transaction (`LivePage.news`).
    """
    endpoint.housekeeping = True
    drafts = endpoint.source.drafts()
    return endpoint.json_body(
        {
            "reading": endpoint.source.news(),
            "drafts": {"store": drafts["store"], "version": drafts["version"]},
        }
    )


# How long a request for the list of other pages waits for the list to change
# before answering it as it stands (`pages_route`). The tab asks again at once, so
# no reader sees the bound. It caps what a wait whose tab has gone holds, since a
# route on a worker thread can't hear its client leave: the thread, and its look at
# the listings every `PRESENCE_CACHE_S`. It also keeps each wait well inside the
# 60 s a proxy in front of the server, such as nginx, waits on a response by default.
PAGES_HOLD_S = 25.0


@functools.cache
def _listing_changes(listings: Path) -> FileChanges:
    """This process's watch of the folder every serving page writes its listing to,
    made when a tab first waits on the list of other pages. The folder is made too,
    as its first listing would make it, since a watch of a missing folder watches
    its parent and would go on missing the listings."""
    listings.mkdir(parents=True, exist_ok=True)
    return FileChanges({listings: False}, lambda _path: True)


def pages_route(endpoint: RouteEndpoint) -> Response:
    """The machine's other live pages and their reading (`presence.pages_reading`),
    once that reading is no longer the one the tab names in `after`: at once for a
    tab that names none.

    A tab following the list keeps one such request out (`host/live-pages.js`), so
    another page's change reaches it once that page's server writes its listing. The
    wait wakes when a listing is written, and looks again every `PRESENCE_CACHE_S`,
    since a server that ends may leave its listing behind and its page leaves the
    list once its lease is seen gone. It answers the list as it stands after
    `PAGES_HOLD_S`, or at its next look once this server begins to stop.
    """
    endpoint.housekeeping = True
    after = endpoint.query.get("after", [""])[-1]
    changes = _listing_changes(state_home() / PAGE_LISTINGS_DIR)
    deadline = time.monotonic() + PAGES_HOLD_S
    while True:
        mark = changes.mark()
        pages = _other_pages(endpoint)
        reading = pages_reading(pages)
        left = deadline - time.monotonic()
        if reading != after or left <= 0 or endpoint.server.stopping:
            return endpoint.json_body({"reading": reading, "pages": pages})
        changes.wait(mark, min(PRESENCE_CACHE_S, left))


def _serve_artifact_resource(endpoint: RouteEndpoint) -> Response | None:
    match = re.fullmatch(
        r"/revisions/(?P<identity>[0-9a-f]+)/(?P<resource>.+)", endpoint.path
    )
    # Media answers at the page root (`DeliveryAddress`), so the identity covers
    # none of it and this address serves none.
    if match is None or match["resource"].startswith(f"{MEDIA_DIR}/"):
        return None
    artifact = addressed_execution(
        endpoint.page_dir, endpoint.source, match["identity"]
    )
    if artifact is None:
        return None
    response = endpoint.revision_resource(
        artifact,
        "/" + match["resource"],
        assets_root(endpoint.page_root, match["identity"]),
    )
    if response is not None:
        # The identity names every byte served beneath it, so these never
        # change. Every document of one page shares this namespace: a gallery's
        # live samples are each a whole runtime importing the same modules, and
        # refetching each one per document queued them behind one another on the
        # origin's few connections for seconds.
        response.headers["Cache-Control"] = IMMUTABLE_CACHE_CONTROL
    return response


def _serve_page_path(endpoint: RouteEndpoint) -> Response | None:
    """Resolve one non-API page path: revision assets, documents, registry, data, or media."""
    path = endpoint.path
    if (served := _serve_artifact_resource(endpoint)) is not None:
        return served
    if path.startswith("/versions/"):
        version = version_num(Path(path).name)
        events = endpoint.source.events()
        mapping = version_revisions(events)
        if version not in endpoint.source.stamped_versions(events):
            return endpoint.json(
                {"error": "not stamped yet; run `leaf page stamp` first"},
                404,
            )
        artifact = endpoint.source.artifact(mapping[version])
        return endpoint.serve_document(artifact, mapping[version], version)
    if path.startswith("/revisions/"):
        if re.fullmatch(rf"/revisions/{REVISION_NAME}\.html", path) is None:
            return endpoint.json({"error": "unknown revision resource"}, 404)
        name = Path(path).name
        revision = revision_num(name)
        if endpoint.source.revision_names.get(revision) != name:
            return endpoint.json({"error": "unknown revision"}, 404)
        return endpoint.serve_document(
            endpoint.source.artifact(revision),
            revision,
            stamped_version(endpoint.source.events(), revision),
        )
    if path == "/registry.json":
        revision = endpoint.source.active_revision()
        if revision is None:
            return None
        # The registry the active revision's documents load beside its resources
        # (`runtime_selection.executing`), which follows a package installed since,
        # as the identity a tab's probe reads here does.
        registry = executing(endpoint.source.artifact(revision)).registry
        endpoint.response_layer = registry["$layer"]["identity"]
        return endpoint.json(registry)
    if (resource := endpoint.source.data_resources.get(path)) is not None:
        endpoint.housekeeping = True
        return resource_response(resource)
    file = endpoint.page_dir / path.lstrip("/")
    # The allowlist rejects traversal spellings; containment is the second
    # boundary for a page directory edited or symlinked after `page init`.
    if file.is_file() and path_is_within(file, endpoint.page_dir):
        ctype = CONTENT_TYPES.get(Path(path).suffix, "application/octet-stream")
        resource = deliver_resource(
            Resource(file, ctype),
            path,
            DeliveryAddress(endpoint.page_root, endpoint.page_root),
        )
        endpoint.housekeeping = True
        response = resource_response(resource)
        if path.startswith(f"/{MEDIA_DIR}/"):
            response.headers["Cache-Control"] = IMMUTABLE_CACHE_CONTROL
        return response
    return None


def handle_get(endpoint: RouteEndpoint) -> Response:
    """Dispatch one authorized GET/HEAD request for a page."""
    path = endpoint.path
    if match := re.fullmatch(r"/api/files/([^/]+)", path):
        if not endpoint.source.writable:
            return endpoint.json(None)
        try:
            file = read_file(endpoint.page_dir, match[1])
        except FileBindingError as error:
            return endpoint.refuse(str(error))
        return endpoint.json(file)
    if match := re.fullmatch(r"/api/files/([^/]+)/beside", path):
        response = serve_file_beside(
            endpoint.page_dir,
            match[1],
            endpoint.query.get("path", [""])[0],
            keyed=endpoint.keyed,
        )
        if response is None:
            return endpoint.not_found()
        endpoint.housekeeping = True
        return response
    if probe_source := serving_runtime().probes.get(path):
        return endpoint.content(200, "text/javascript; charset=utf-8", probe_source)
    if path == "/":
        served_root = endpoint.source.served_document()
        if served_root is None:
            return endpoint.json({"error": missing_revision(endpoint.page_dir)}, 404)
        return endpoint.serve_document(*served_root)
    if path == "/api/news":
        return news_route(endpoint)
    if path == "/api/pages":
        return pages_route(endpoint)
    if path == "/api/drafts":
        return endpoint.json_body(endpoint.source.drafts())
    if path == "/api/events":
        # The log as logged, for a reader that folds it itself; a tab reads the
        # readings `/api/state` makes of it (`served_state.page`).
        return endpoint.json_body(endpoint.source.events())
    if path == "/api/state":
        # Versions pass through the endpoint's own view, so a preview state
        # agrees with the version it serves.
        try:
            revision = requested_view_revision(endpoint.query, endpoint.headers)
            state = endpoint.page_state(revision)
        except ValueError as error:
            return endpoint.json({"error": str(error)}, 400)
        # The layer the state was read in, which names the revision it shows: reading
        # state activates the page's source, which may leave a newer revision active
        # than the one `_answer` resolved before the read.
        endpoint.response_layer = state["layer"]["identity"]
        answer = endpoint.json_body(endpoint.sent(state))
        # What the answer holds turns on the reading, data and revision the tab
        # names (`CACHE_CONTROL`).
        answer.headers["Vary"] = (
            "Leaf-Held-Basis, Leaf-Data-Version, Leaf-View-Revision"
        )
        return answer
    if path == "/api/view":
        try:
            revision = requested_view_revision(endpoint.query, endpoint.headers)
            if revision is None:
                raise ValueError("view revision is required")
            sequence = _requested_view_sequence(endpoint.query)
            comparison = endpoint.state_service().page_comparison(revision, sequence)
        except ValueError as error:
            return endpoint.json({"error": str(error)}, 400)
        return endpoint.json(comparison)
    if path == "/api/inspect":
        from leaf.serving.page_inspection import inspect_artifact

        try:
            revision = requested_view_revision(endpoint.query, endpoint.headers)
            if revision is None:
                raise ValueError("view revision is required")
            if revision not in endpoint.source.revision_names:
                raise ValueError(f"unknown view revision r{revision}")
        except ValueError as error:
            return endpoint.json({"error": str(error)}, 400)
        artifact = endpoint.source.artifact(revision)
        report = inspect_artifact(artifact, revision)
        endpoint.response_layer = revision_layer(endpoint.source, revision)
        return endpoint.json(report)
    # Browsers ask for this unprompted, and go on asking where nothing in the
    # markup names an icon — the runtime's link is written as the chrome is built,
    # which is after the parse. Answering "no content" rather than letting it fall
    # through to 404 keeps the console clean, which is what makes an empty console
    # worth asserting on (the browser render suite).
    if path == "/favicon.ico":
        return endpoint.content(204, "image/x-icon", b"")
    if path.startswith("/revisions/") or SERVED_PATH.fullmatch(path):
        if (served := _serve_page_path(endpoint)) is not None:
            return served
    return endpoint.json({"error": "not found"}, 404)


def writable_gate(endpoint: RouteEndpoint) -> Response | None:
    if not endpoint.source.writable:
        return endpoint.refuse("the preview server is read-only", 403)
    return None


def layer_gate(endpoint: RouteEndpoint) -> Response | None:
    """Hold a write to the vocabulary the tab speaks.

    The tab names the revision it reads (`named_revision`) and sends the layer
    identity it was built from. A stale runtime gets the identity it should
    speak (`revision_layer`) instead of a verdict in a vocabulary it no longer
    speaks; the body was already read, so the connection stays reusable. The
    revision it held the write to is `layer_revision`, which a handler reads
    rather than resolving the active revision again after an activation may have
    moved it, and the identity is resolved from that same reading."""
    try:
        endpoint.layer_revision = named_revision(
            endpoint.query, endpoint.headers, endpoint.source
        )
    except ValueError as error:
        return endpoint.refuse(str(error))
    endpoint.response_layer = revision_layer(endpoint.source, endpoint.layer_revision)
    if endpoint.headers.get("Leaf-Layer") != endpoint.response_layer:
        return endpoint.json({"layer": endpoint.response_layer})
    return None


def body_gate(endpoint: RouteEndpoint) -> Response | None:
    if endpoint.posted_error:
        return endpoint.refuse(endpoint.posted_error)
    return None


def live_files_gate(endpoint: RouteEndpoint) -> Response | None:
    try:
        view_revision = requested_view_revision(endpoint.query, endpoint.headers)
    except ValueError as error:
        return endpoint.refuse(str(error))
    if not endpoint.source.writable or (
        view_revision is not None and view_revision != endpoint.source.active_revision()
    ):
        return endpoint.refuse("This view cannot edit live files.", 403)
    return None


def same_origin_gate(endpoint: RouteEndpoint) -> Response | None:
    expected_origin = f"{endpoint.request.url.scheme}://{endpoint.request.url.netloc}"
    if endpoint.headers.get("Origin") != expected_origin:
        return endpoint.refuse("This request requires this page's origin.", 403)
    return None


def _live_page_gate(label: str) -> Callable[[RouteEndpoint], Response | None]:
    def gate(endpoint: RouteEndpoint) -> Response | None:
        if endpoint.parent is not None or not endpoint.source.writable:
            return endpoint.refuse(f"{label} available only in live pages.", 403)
        return None

    return gate


llm_gate = _live_page_gate("LLM access is")
connection_gate = _live_page_gate("HTTP connections are")


def fetch_connection(endpoint: RouteEndpoint, name: str) -> Response:
    from leaf.serving.http_connections import ConnectionError, fetch

    try:
        return endpoint.json(fetch(endpoint.page_dir, name, endpoint.posted))
    except ConnectionError as error:
        return endpoint.json(error.json(), error.status)


def generate_llm(endpoint: RouteEndpoint) -> Response:
    # Keep inference off page startup and ordinary request paths.
    from leaf.agents.llm import LLMError, generate

    try:
        return endpoint.json(generate(endpoint.page_dir, endpoint.posted))
    except LLMError as error:
        return endpoint.json(error.json(), error.status)


def save_file_route(endpoint: RouteEndpoint, name: str) -> Response:
    try:
        return endpoint.json(save_file(endpoint.page_dir, name, endpoint.posted))
    except StaleFileError as error:
        return endpoint.json({"error": str(error), "current": error.current}, 409)
    except (FileBindingError, UnicodeEncodeError) as error:
        return endpoint.refuse(str(error))


def write_draft_route(endpoint: RouteEndpoint) -> Response:
    try:
        return endpoint.json_body(write_draft(endpoint.page_dir, endpoint.posted))
    except ValueError as error:
        return endpoint.refuse(str(error))


def observe_reader_route(endpoint: RouteEndpoint) -> Response:
    endpoint.housekeeping = True
    # Captured render previews are instruments, not the reader's browser.
    if not endpoint.source.writable:
        return endpoint.content(204, "text/plain", b"")
    try:
        observe_reader(endpoint.page_dir, endpoint.posted)
    except ValueError as error:
        return endpoint.refuse(str(error))
    return endpoint.content(204, "text/plain", b"")


def record_interactions(endpoint: RouteEndpoint) -> Response:
    endpoint.housekeeping = True
    try:
        batch = admit_batch(endpoint.posted)
    except ValueError as error:
        return endpoint.refuse(str(error))
    # Every sample directory is temporary, including a nested sample's
    # parent. Retain all descendants in the authored page's trace, with
    # their complete root-relative addresses surviving ancestor release.
    owner = endpoint.interaction_owner()
    page = (
        child_interaction_page(endpoint.page_root, owner.page_root)
        if owner is not endpoint
        else "/"
    )
    append_observations(
        owner.page_dir, client_records(batch["tab"], page, batch["entries"])
    )
    return endpoint.content(204, "text/plain", b"")


def create_sample(endpoint: RouteEndpoint) -> Response:
    template = endpoint.posted.get("template")
    source = endpoint.posted.get("source")
    if (template is None) == (source is None):
        return endpoint.refuse(
            "sample requires either a template id or source document"
        )
    if template is not None and (not isinstance(template, str) or not template):
        return endpoint.refuse("a sample's template must be a template id")
    if source is not None and (not isinstance(source, str) or not source):
        return endpoint.refuse("a sample's source must be a nonempty HTML document")
    message = endpoint.posted.get("message")
    if source is not None and message is not None:
        return endpoint.refuse("a generated sample cannot name a parent message")
    if message is not None and (not isinstance(message, str) or not message):
        return endpoint.refuse("a sample's message must be a message id")
    revision = endpoint.layer_revision
    if revision is None:
        return endpoint.refuse("sample requires an active parent revision")
    try:
        # The parent reading is complete before allocation, which validates
        # and writes only the child's directory.
        artifact, events, data = endpoint.source.sample_inputs(revision)
        asset_root = endpoint.sample_asset_root(revision)
        identity = endpoint.samples.create(
            endpoint.page_dir,
            artifact,
            endpoint.source.revision(revision).document,
            events,
            data,
            template,
            message,
            asset_root,
            source=source,
        )
    except (ValueError, Rejected) as error:
        return endpoint.refuse(str(error))
    root = f"{endpoint.page_root}/api/samples/{identity}"
    return endpoint.json(
        {
            "url": root + "/",
            "page": child_interaction_page(
                root, endpoint.interaction_owner().page_root
            ),
        }
    )


def store_media(endpoint: RouteEndpoint) -> Response:
    assert isinstance(endpoint.posted, bytes)
    try:
        media_path = store_uploaded_media(
            endpoint.page_dir,
            endpoint.posted,
            endpoint.headers.get("Content-Type", ""),
        )
    except MediaUploadError as error:
        return endpoint.refuse(str(error))
    return endpoint.json({"path": media_path})


def accept_event_route(endpoint: RouteEndpoint) -> Response:
    view_revision = requested_view_revision(endpoint.query, endpoint.headers)
    status, answer = event_endpoint.accept_event(endpoint.page_dir, endpoint.posted)
    state = endpoint.page_state(view_revision)
    if answer.get("ok") and endpoint.server.on_admitted is not None:
        endpoint.server.on_admitted()
    envelope = scope_page_urls(answer, endpoint.page_root)
    return endpoint.json_body(
        event_endpoint.with_state(envelope, state, endpoint.sent(state)), status
    )


# Every POST a page answers, by path pattern. A route lists its gates in the
# order they refuse; its body is already read when the first one runs. File
# writes are mechanical editing, outside event admission and layer vocabulary,
# so only the mutable, same-origin page writes them. A sample allocates an
# independent page from the frozen reading and writes nothing to its parent, so
# a read-only preview creates one too.
POST_ROUTES: Mapping[str, PostRoute] = {
    r"/api/connections/(?P<name>[^/]+)": PostRoute(
        fetch_connection,
        (connection_gate, same_origin_gate, body_gate),
    ),
    "/api/llm": PostRoute(generate_llm, (llm_gate, same_origin_gate, body_gate)),
    r"/api/files/(?P<name>[^/]+)": PostRoute(
        save_file_route,
        (live_files_gate, same_origin_gate, body_gate),
    ),
    "/api/reader": PostRoute(observe_reader_route, (body_gate,)),
    "/api/draft": PostRoute(write_draft_route, (writable_gate, body_gate)),
    "/api/interaction": PostRoute(record_interactions, (body_gate,)),
    "/api/samples": PostRoute(create_sample, (layer_gate, body_gate)),
    "/api/media": PostRoute(
        store_media,
        (writable_gate, layer_gate, body_gate),
        decode=parse_uploaded_media,
    ),
    "/api/event": PostRoute(
        accept_event_route,
        (writable_gate, layer_gate, body_gate),
        events=True,
    ),
}
