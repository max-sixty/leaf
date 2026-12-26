"""HTTP transport, request lifecycle, and endpoint wiring for one served page.

The transport is Starlette over uvicorn (`hosting.py` owns the server). This module
owns the per-request endpoint lifecycle (`PageEndpoint`, `SampleEndpoint`), the
authorization and fault boundary (`_answer`), state/tail delivery (`page_state`,
`sent`), and the ASGI factories (`page_endpoint`, `page_app`). Its siblings own
request guards and headers (`http_security.py`), document/asset delivery
(`http_assets.py`), and GET/POST route dispatch and handlers (`http_routes.py`).

Blocking requests run in AnyIO workers without a shared concurrency limit, so a
slow external operation cannot hold a fixed set of slots away from page updates.
Each request owns its work; inference releases its page transaction before waiting
for the harness.

A document runs this process's browser runtime (`runtime_selection`), whose identity
is part of the address of the resources a document loads (`http_assets.assets_path`)
and is named on every answer (`Leaf-Runtime`), so a tab running another runtime
refuses the answer and reloads. A website release already
names its runtime, so its answers name none, and the edge in front of it names the
release (`worker/src/index.ts`).
"""

import html
import json
import math
import re
import time
from collections.abc import Mapping
from dataclasses import replace
from email.utils import formatdate
from functools import cached_property, partial
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, quote

import anyio
import anyio.from_thread
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import MutableHeaders
from starlette.middleware.gzip import GZipMiddleware
from starlette.requests import Request
from starlette.responses import RedirectResponse, Response

from leaf.base.event_reader import read_events
from leaf.base.refusals import Refused
from leaf.base.schema import ANOTHER_PAGE, NO_KEY
from leaf.base.server import (
    is_loopback,
    link_command,
    page_root,
    preview_metadata,
    read_service,
)
from leaf.log.observation_log import append_observations
from leaf.records.transaction import reading_page
from leaf.serving.event_endpoint import event_fault, event_rejection
from leaf.serving.http_assets import (
    assets_root,
    compose_served_document,
    document_delivery,
    execution_for_revision,
    page_scope,
    revision_resource_response,
)
from leaf.serving.http_routes import (
    POST_ROUTES,
    PostRoute,
    handle_get,
    named_revision,
    revision_layer,
    serve_artifact_resource,
)
from leaf.serving.http_security import (
    CACHE_CONTROL,
    MAX_POSTED_BYTES,
    SAMPLE_POLICY,
    STRICT,
    apply_loopback_proxy_headers,
    check_key_authorization,
    delivery_headers,
    key_cookie_name,
    key_cookies,
    sample_cors_headers,
)
from leaf.serving.revision_delivery import Delivery
from leaf.serving.samples import Samples
from leaf.serving.served_state.service import LivePage, PageSource, PageStateService
from leaf.serving.served_state.tail import answer as tail_answer
from leaf.source.layer import running_leaf, selected_layer
from leaf.source.registry.storage import require_layer
from leaf.source.revision_artifact import RevisionArtifact
from leaf.source.runtime_selection import executing, serving_runtime

# A code block's Copy (`browser/styles/components/integration.css`, `.lf-code-copy`) for
# the notice below. A browser without the key can't load Leaf's runtime or stylesheets,
# so the notice carries this look and script itself, with the runtime's icon module
# inlined ahead of the script. The selection command copies over plain HTTP too, where
# there is no Clipboard API.
_COPY_STYLE = """
pre{position:relative}
pre button{position:absolute;top:4px;right:4px;box-sizing:border-box;width:24px;
height:24px;padding:0;display:grid;place-items:center;border-radius:6px;
border:1px solid color-mix(in srgb,CanvasText 25%,transparent);background:Canvas;
color:color-mix(in srgb,CanvasText 64%,Canvas);cursor:pointer;user-select:none}
pre button:hover{color:CanvasText}
pre svg{width:12px;fill:none;stroke:currentColor;stroke-width:1.6;
stroke-linecap:round;stroke-linejoin:round}
@media(hover:hover){pre:not(:hover,:has(:focus-visible)) button{opacity:0}}
@media(hover:none){pre{padding-right:2.25rem}}
"""
_COPY_SCRIPT = """
const button = document.querySelector("pre button");
const icon = button.firstElementChild;
const say = (symbol, words) => {
  setSymbol(icon, symbol);
  button.title = words;
};
let reset;
button.addEventListener("click", () => {
  getSelection().selectAllChildren(document.querySelector("pre code"));
  if (document.execCommand("copy")) {
    getSelection().removeAllRanges();
    say("check", "Code copied");
  } else say("cross", "Unable to copy code");
  clearTimeout(reset);
  reset = setTimeout(say, 1000, "copy", "Copy code");
});
say("copy", "Copy code");
"""


def _no_key_html(page_dir: Path, server_id: str) -> bytes:
    """What a browser without the key shows: how to get a link that carries it. The
    command opens the server the page's record names, which a temporary one never is."""
    service = read_service(page_dir)
    if service and service["server_id"] == server_id:
        command = html.escape(link_command(service["host"], service["port"]))
        symbols = serving_runtime().source["/runtime/lib/symbols.js"].data.decode()
        ask = (
            "Ask your agent, or run this on the machine Leaf runs on to print one:</p>"
            f"<pre><code>{command}</code>"
            "<button type=button><svg viewBox='0 0 16 16' aria-hidden=true></svg>"
            "</button></pre>"
            f"<script type=module>{symbols}{_COPY_SCRIPT}</script>"
        )
    else:
        ask = "Ask your agent.</p>"
    return (
        "<!doctype html><html lang=en><meta charset=utf-8>"
        "<meta name=viewport content='width=device-width,initial-scale=1'>"
        "<meta name=color-scheme content='light dark'>"
        "<title>Leaf — key required</title>"
        "<style>body{font:15px/1.5 system-ui,sans-serif;max-width:34rem;"
        "margin:18vh auto;padding:0 1.25rem}"
        "pre,code{font:13px/1.5 ui-monospace,Menlo,monospace}"
        "pre{white-space:pre-wrap;"
        "overflow-wrap:anywhere;user-select:all;padding:.75rem 1rem;"
        "border:1px solid color-mix(in srgb,currentColor 25%,transparent);"
        f"border-radius:6px}}{_COPY_STYLE}</style>"
        f"<h1>Key required</h1><p>To continue, {NO_KEY}.</p><p>No link? {ask}\n"
    ).encode()


class PageEndpoint:
    """One request against one page, from its arrival to the response it becomes.

    `page_app` makes one per request and throws it away with it, so the routes read
    the request off `self` and return the response they answer with. The transport
    underneath is uvicorn's: framing, keep-alive, the peer that closes mid-answer, and
    the body a route never asked for are its business, not this file's. What stays here
    is the page's own boundary — selection, authorization, state delivery, sample
    delegation, and the faults the page's status has to be able to show.
    """

    POST_ROUTES: Mapping[str, PostRoute] = POST_ROUTES

    def __init__(
        self,
        request: Request,
        server,
        *,
        page_dir: Path | None = None,
        token: str | None = None,
        preview: dict | None = None,
        page_snapshot=None,
        publication=None,
        release: str | None = None,
        page_root: str = "",
    ) -> None:
        self.request = request
        self.server = server
        self.method = request.method
        self.headers = request.headers
        # Path and query apart, because `_select_page` rewrites the path: a multiplexed
        # transport strips its own prefix there and every route below reads the page's
        # own address, while the query it arrived with is untouched either way.
        # ASGI already decoded the path; rebuilding a URL encodes literal ?/# again.
        # A local page's own root goes first (`server.page_root`), whichever page's it is:
        # an address may be the one this page had before its directory moved, or may name
        # the page this port served before. The tab goes on to this page's own once it has
        # the document (`bootstrap.js`).
        self.path = re.sub(r"^/[0-9a-f]{16}(?=/|$)", "", request.scope["path"]) or "/"
        self.query = parse_qs(request.url.query)
        # The page this request is against. A one-page server binds it here for the
        # life of the server, through `page_endpoint`; a multiplexed transport binds
        # each request in `_select_page`, from the address it arrived at.
        self._page_dir = page_dir
        self.token = token
        self.preview = preview
        self.page_snapshot = page_snapshot
        # Published website pages use the complete server contract without a Leaf work
        # claim. Their panel reads this explicit presentation fact instead of mistaking
        # the deliberately unattended page for an abandoned ordinary Leaf.
        self.publication = publication
        # A website release spans its document, static layer and container image.
        # Ordinary page servers have no release boundary beyond their layer identity.
        self.release = release
        # The path the page is served under, which `path` leaves out: a local page's
        # own (`server.page_root`), a published page's or a sample's child's. Only
        # Leaf-owned routes are rewritten under it.
        self.page_root = page_root
        # Whether the request is at that path, or a page at it sent the tab: another site
        # can't know the one, and its browser names the other in `Referer`.
        self.addressed = f"{request.scope['path']}/".startswith(f"{page_root}/")
        self.sent_by_page = f"{page_root}/" in self.headers.get("Referer", "")
        # The layer identity this answer speaks: none until `_get` or `_answer` names
        # the layer of the revision the tab reads, narrowed by a route to the revision
        # it actually served.
        self.response_layer = ""
        # The revision the tab reads, on a route that refuses one the page lacks
        # (`http_routes.revision_gate`). None until that gate runs.
        self.view_revision: int | None = None
        # Set by `authorized` when the key arrived in the query.
        self.set_cookie = False
        # Set by `authorized` when the Strict cookie alone opened the page.
        self.typed = False
        # Set by `authorized` when the request carried the page's key, as only the
        # keyed local server's requests do (`http_assets.serve_file_beside`).
        self.keyed = False
        # A declared body no route will read. The answer closes the connection, so the
        # transport doesn't drain a body the peer may never finish sending.
        self.body_unread = False
        # Set by a route whose successful answer is housekeeping rather than
        # interaction history, which `_record_response` leaves out of the trace: the
        # news stream, which every visible page holds, a resource's bytes, which a
        # document load asks for a few hundred times, or a tab's own reports. A refusal or fault on any of these is still traced.
        self.housekeeping = False
        self.event_refusal_codes: list[str] | None = None
        # Set when the route names a child capability, including a revoked one.
        # The opaque child must be able to read refusals and faults as HTTP too.
        self.sample_request = False
        # The endpoint a sample's child answers inside (`SampleEndpoint`); None for
        # the authored page.
        self.parent: PageEndpoint | None = None
        # A POST's body and the refusal reading it earned, which `_answer` reads only
        # once the request is authorized. Empty until then, so a fault met before
        # that still answers in the route's shape.
        self.posted: Any = {}
        self.posted_error: str | None = None
        self.retained_samples: list[Any] = []

    @property
    def page_dir(self) -> Path:
        """The page bound before a request enters a page route."""
        assert self._page_dir is not None
        return self._page_dir

    @page_dir.setter
    def page_dir(self, value: Path | None) -> None:
        self._page_dir = value

    @property
    def samples(self) -> Samples:
        return self.server.samples.setdefault(self.page_dir, Samples())

    @property
    def source(self) -> PageSource:
        """The page every route reads: the capture this server was given, or the
        bound page directory, read anew.

        Derived rather than stored, because a multiplexed transport binds the page
        directory in `_select_page`, after construction."""
        if self.page_snapshot is not None:
            return self.page_snapshot
        return LivePage(self.page_dir)

    def interaction_owner(self) -> "PageEndpoint":
        """The durable authored page retaining every descendant sample's trace."""
        owner = self
        while owner.parent is not None:
            owner = owner.parent
        return owner

    async def __call__(self, scope, receive, send) -> None:
        """Serve through Starlette, decorating its final headers and status once."""
        started = time.monotonic()
        response = await anyio.to_thread.run_sync(
            self._response, limiter=anyio.CapacityLimiter(math.inf)
        )

        async def deliver(message):
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers["Date"] = formatdate(usegmt=True)
                headers.setdefault("Cache-Control", CACHE_CONTROL)
                headers.update(self._delivery_headers())
                if self.set_cookie:
                    assert self.token is not None
                    for cookie in key_cookies(
                        self.token, self.headers, self.request.url.scheme
                    ):
                        headers.append("Set-Cookie", cookie)
                if self.typed:
                    # No user types an address into a frame.
                    headers.setdefault(
                        "Content-Security-Policy", "frame-ancestors 'none'"
                    )
                if self.sample_request:
                    headers.update(sample_cors_headers(self.headers))
                    headers.setdefault("Content-Security-Policy", SAMPLE_POLICY)
                await self._record_response(message["status"], started)
            elif self.method == "HEAD":
                message = {**message, "body": b""}
            await send(message)

        # A reader on another device waits on the network, and one on this machine would
        # wait on the compression. A website's edge compresses for its own readers.
        client = scope.get("client")
        if self.release is None and client and not is_loopback(client[0]):
            response = GZipMiddleware(response, compresslevel=6)
        await response(scope, receive, deliver)

    def _response(self) -> Response:
        """Read and answer this request on the serving loop's worker thread."""
        if self.method in {"GET", "HEAD"}:
            return self._answer(self._get)
        if self.method == "OPTIONS":
            return self._answer(self.not_found)
        if self.method == "POST":
            return self._answer(self._post, prepare=self._read_posted)
        return self.json({"error": f"unsupported method {self.method}"}, 501)

    async def _record_response(self, status: int, started: float) -> None:
        # The request boundary sees successful answers and refusals alike. Keep
        # query strings (including the access key) and request bodies out of it.
        if (
            self._page_dir is not None
            and self.parent is None
            and not (self.housekeeping and status < 400)
        ):
            try:
                await run_in_threadpool(
                    append_observations,
                    self.page_dir,
                    [
                        {
                            "source": "server",
                            "type": "request",
                            "method": self.method,
                            "path": self.path,
                            "status": status,
                            **(
                                {"findingCodes": self.event_refusal_codes}
                                if self.event_refusal_codes is not None
                                else {}
                            ),
                            "durationMs": round((time.monotonic() - started) * 1000, 3),
                        }
                    ],
                )
            except OSError as error:
                # A diagnostic write must not turn an admitted event into a
                # transport failure: the browser would retry an action that landed.
                await run_in_threadpool(self.record_fault, error)

    def read_body(self, limit: int) -> bytes | None:
        """The request body, read from inside the route that has earned it, and
        kept only up to a bound the route states — `None` says the peer went past it.

        Deliberately not read on arrival: the key gate is upstream of every read
        here, so an unauthenticated peer can neither choose an allocation nor park
        a request on bytes it never sends. Past the bound the rest is read and
        discarded rather than refused unread: a close with bytes still arriving
        resets the connection, and a browser still sending its body reports the
        reset instead of the refusal.
        """

        async def read() -> bytes | None:
            kept: bytearray | None = bytearray()
            async for chunk in self.request.stream():
                if kept is not None:
                    kept += chunk
                    if len(kept) > limit:
                        kept = None
            return None if kept is None else bytes(kept)

        return anyio.from_thread.run(read)

    def state_service(self) -> PageStateService:
        return PageStateService(
            self.page_dir,
            source=self.source,
            preview=self.preview,
            publication=self.publication,
        )

    def page_state(self, view_revision: int | None = None) -> dict:
        """The current reading used by GET and accepted POST responses.

        The status a reading dates its activity by is meaningful only beside the log
        snapshot it was read with. Every response therefore keeps the page
        transaction through both files.

        The reading is taken after the activation this response performs and
        before any file the state is built from is read, and that order is the whole
        of its correctness. Taken after the reads, it could name a write this response
        does not carry, and a tab comparing it with the freshness answer would never
        ask for that write — the one way a reading like this loses an update rather
        than merely repeating one. Taken before the activation, it would miss the
        write this response itself made, and the tab would be told to ask again for
        what it was just handed. Between the two, the worst case is a token already
        stale on arrival, which costs one more request and no news.

        What a tab is sent of it is `sent`'s to say.
        """
        state = self.state_service().page_state(view_revision)
        # The answer names the layer its state was read in. The activation above may have
        # left a newer revision active than the one `_named_layer` read.
        self.response_layer = state["layer"]["identity"]
        return state

    def sent(self, state: dict) -> dict:
        """What a tab is sent of `state`: only what changed since the reading it names
        by `Leaf-Held-Basis`, where this process still remembers that reading, else the
        whole of it (`served_state.tail`). Without this every update's answer would
        carry back every record and past event the tab already holds.

        A whole answer to a tab that names, in `Leaf-Data-Version`, the data version
        it still holds leaves out its sources for the tab to restore (`completeState`
        in `transport/server-client.js`), as leaf.page's edge does for the answers it stores
        (`prepareStateDelivery` in `worker/src/storage.ts`). Only a whole answer is
        cut, and only once its reading is remembered whole, since a patch carries just
        the sources that changed since the held reading.

        A capture's readings are whole and unnamed: a render check reads them, or
        leaf.page saves them as a published page's responses, one for each revision,
        and none is a reading a tab goes on to extend from this process, so
        remembering them would only push out the readings the tabs hold."""
        answer = (
            state
            if self.page_snapshot is not None
            else tail_answer(state, self.headers.get("Leaf-Held-Basis"), self.page_dir)
        )
        if "since" not in answer and (
            self.headers.get("Leaf-Data-Version") == answer["data"]["version"]
        ):
            answer = {**answer, "data": {"version": answer["data"]["version"]}}
        return answer

    def authorized(self) -> bool:
        """The key, from the handover URL or from the cookie an earlier request
        set out of it. One arrival is enough: the runtime's own fetches are
        relative and carry no query, and the bootstrap leaves only the page's own
        address in the tab, which the cookie authorizes on reload or from a
        bookmark. Loading the page renews the cookie so an actively used browser
        stays authorized without re-opening a keyed link. Delivery also declares
        the key for the explicit Share control; ordinary page requests continue
        to use the cookie.

        Which cookie counts depends on what else shows that the user sent the request
        (`validation.md`, "Delivery policy"). None opens a tab at another page's
        address, such as one still open on the page this port served before."""
        assert self.token is not None
        cookie = key_cookie_name(self.token)
        if self._opens_a_tab() and not (self.addressed or self.sent_by_page):
            names_no_page = self.path == self.request.scope["path"]
            by_user = self.headers.get("Sec-Fetch-Site", "none") == "none"
            cookie = cookie + STRICT if names_no_page and by_user else None
        ok, set_cookie = check_key_authorization(
            self.token, self.query.get("t", [""])[0], self.request.cookies, cookie
        )
        if not ok:
            return False
        self.typed = not set_cookie and cookie != key_cookie_name(self.token)
        if set_cookie or (self.method == "GET" and self.path == "/"):
            self.set_cookie = True
        self.keyed = True
        return True

    def _opens_a_tab(self) -> bool:
        """Whether a browser asks for something to show in a tab, window or frame."""
        return self.method in {"GET", "HEAD"} and "text/html" in self.headers.get(
            "Accept", ""
        )

    def _delivery_headers(self) -> dict[str, str]:
        return delivery_headers(
            path=self.path,
            response_layer=self.response_layer,
            server_id=self.server.server_id,
            release=self.release,
            body_unread=self.body_unread,
        )

    def content(self, status: int, ctype: str, body: bytes) -> Response:
        """Encode a body whose producer has already addressed its dependencies."""
        return Response(body, status_code=status, headers={"Content-Type": ctype})

    def json(self, obj, status: int = 200) -> Response:
        if (
            status >= 400
            and isinstance(obj, dict)
            and obj.get("final") is True
            and self._speaks_events()
        ):
            self.event_refusal_codes = [finding["code"] for finding in obj["findings"]]
        return self.content(
            status,
            "application/json",
            json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode(),
        )

    def _select_page(self) -> Response | None:
        """Bind this request to a page before entering its HTTP boundary.

        A one-page server is bound already, by the constructor `page_endpoint` binds.
        Multiplexed transports override this hook and answer instead of binding: with
        the refusal an unknown route has earned, or with a transport-owned route's own
        response, such as a health check.
        """
        return None

    def not_found(self) -> Response:
        # No route reads this body, so the answer closes the connection (`body_unread`).
        if self.headers.get("Content-Length") or self.headers.get("Transfer-Encoding"):
            self.body_unread = True
        return self.json({"error": "not found"}, 404)

    def _read_posted(self) -> tuple[Any, str | None]:
        """The route's POSTed body, or the refusal it has already earned.

        Reading and parsing can fail in different ways, all before a write is possible.
        Each earns a deterministic refusal; an unexpected exception remains inside
        `_answer`, where the event outbox treats it as retryable. A path no route
        serves is never read, since `_post` answers it 404.
        """
        if self._post_route is None:
            return {}, None
        route, _ = self._post_route
        return route.decode(
            self.read_body(MAX_POSTED_BYTES), self.headers.get("Content-Type", "")
        )

    def _speaks_events(self) -> bool:
        """Whether this request's route answers in the event door's shape."""
        if self.method != "POST":
            return False
        selected = self._post_route
        return selected is not None and selected[0].events

    def _fault(self, error: str) -> Response:
        """Answer a fault in the shape spoken by the route that met it."""
        if self._speaks_events():
            status, body = event_fault(self.posted, error)
            return self.json(body, status)
        return self.json({"error": error}, 500)

    def refuse(self, error: str, status: int = 400) -> Response:
        """Answer a refusal in the shape spoken by the route that produced it."""
        if self._speaks_events():
            status, body = event_rejection(self.posted, Refused(error), status)
            return self.json(body, status)
        return self.json({"error": error}, status)

    def _answer(self, route, prepare=None) -> Response:
        """One boundary for page selection, authorization, preparation, and faults.

        Unanswered, a fault would reach the transport, which has no page to say it
        about — and the page's status would read "Server offline" about a server that is
        up. So every fault becomes a 500 naming itself, which the status can show to
        the one person still looking, and `record_fault` keeps a copy for whoever
        else reads this host. This is the only place a 500 is written: a route that
        cannot answer raises rather than composing one of its own, so no fault
        reaches a browser without passing the record. A document alone is served
        around a fault, that of the state answer it carries (`first_answer`). Authorization lives here:
        a disposable child's unguessable path grants that child's routes; every
        parent route requires its handover key or cookie. A route added later
        cannot be the one that forgot to ask.
        POST preparation is deliberately after that gate, so an unknown peer cannot
        choose a body-read cost.

        A refused key answers 401 with `{"error": NO_KEY}` on API and non-HTML
        requests, the event door included, and a short HTML page carrying
        `NO_KEY` on browser document navigations (`GET`/`HEAD` accepting
        `text/html` outside `/api/`). It is no judgment of what was sent, which
        nobody read, and it holds only until the browser presents the key again:
        opening the printed link in any tab sets the cookie the next request
        carries. So it is never an event rejection, whose `final` would have the
        browser drop the gesture; the runtime keeps the gesture pending and
        names the link (`transport/server-client.js`).

        A tab of another page answers 409 with `{"error": ANOTHER_PAGE}`: a local
        server's port passes to another page's server once it stops, while a tab of
        the first page stays open, and what the user writes there belongs in that
        page's log, not this one's (`http_assets.page_scope`). Like a refused key it
        judges nothing that was sent, so the tab keeps its gestures and sends them once
        its own page is served there again. HTTP's own word for this is 421, but
        Chromium and Firefox send a request answered 421 a second time by themselves.
        An address under a release or a sample's capability names its page itself.
        """
        prepared = False
        try:
            answered = self._select_page()
            if answered is not None:
                return answered
            sample_answer = self._sample_request()
            if sample_answer is not None:
                return sample_answer
            if not self.authorized():
                if prepare:
                    self.body_unread = True
                if self._opens_a_tab() and not self.path.startswith("/api/"):
                    return self.content(
                        401,
                        "text/html; charset=utf-8",
                        _no_key_html(self.page_dir, self.server.server_id),
                    )
                return self.json({"error": NO_KEY}, 401)
            if self._opens_a_tab() and self.sent_by_page and not self.addressed:
                # A page's script can spell an address from the server's root.
                query = self.request.url.query
                return RedirectResponse(
                    self.page_root + quote(self.path) + (query and f"?{query}")
                )
            named = self.headers.get("Leaf-Page")
            if (
                named is not None
                and self.release is None
                and self.parent is None
                and named != page_scope(self.page_dir)
            ):
                if prepare:
                    self.body_unread = True
                return self.json({"error": ANOTHER_PAGE}, 409)
            if prepare:
                self.response_layer = self._named_layer()
                self.posted, self.posted_error = prepare()
                prepared = True
            return route()
        except Exception as error:
            # Not a refusal: a fault may have landed either side of the append, so the
            # browser must retry the same attempt instead of putting its gesture back.
            if prepare and not prepared:
                self.body_unread = True
            self.record_fault(error)
            return self._fault(f"{type(error).__name__}: {error}")

    def record_fault(self, error: Exception) -> None:
        """Keep a copy of the fault above for a reader other than this browser.

        The kernel has nowhere to keep one. A detached serve's streams go nowhere
        (`detached`), and a foreground serve's carry its URL and lifetime to
        whoever reads them, not a line per fault. The 500's own body is what Leaf
        says by default, and it reaches the one person still looking at the page. A host
        whose streams are read overrides this to keep the operator's copy too.
        """

    def _sample_request(self) -> Response | None:
        """An unguessable child path authorizes only that disposable page.

        Opaque frames cannot carry the parent cookie. Every native loader and API
        uses this same child capability, before the parent cookie gate.
        """
        match = re.fullmatch(
            r"/api/samples/([a-f0-9]{32}(?:~[a-f0-9]{64})?)(/.*)?", self.path
        )
        if match is None:
            return None
        self.sample_request = True
        # Preflight grants no page access. The actual request below checks the
        # capability, so a late read can receive its 404 even after revocation.
        if self.method == "OPTIONS":
            return self.content(204, "text/plain", b"")
        segment, inside = match.groups()
        identity = segment.split("~", 1)[0]
        sample = self.samples.get(identity)
        if sample is None:
            return self.not_found()
        if self.method == "POST" and inside == "/api/release":
            self.read_body(MAX_POSTED_BYTES)
            self.samples.release(identity)
            return self.json({"released": True})
        child = SampleEndpoint(
            self.request,
            self.server,
            parent=self,
            path=inside or "/",
            asset_root=sample.asset_root,
            page_dir=sample.directory,
            page_root=f"{self.page_root}/api/samples/{segment}",
            sample=sample,
        )
        self.retained_samples.append(sample)
        answer = child._response()
        self.response_layer = child.response_layer
        self.housekeeping = child.housekeeping
        self.body_unread = child.body_unread
        return answer

    def _named_layer(self) -> str:
        """The layer identity an answer speaks unless its route serves another
        revision. It is the one the tab reading `named_revision` speaks
        (`revision_layer`), or the page's own layer's when the tab names a malformed
        revision."""
        try:
            revision = named_revision(self.query, self.headers, self.source)
        except ValueError:
            revision = None
        return revision_layer(self.source, revision)

    def _document_asset_root(self, revision: int) -> str:
        """The immutable dependency namespace selected for this document."""
        return assets_root(
            self.page_root, execution_for_revision(self.page_dir, self.source, revision)
        )

    def sample_asset_root(self, revision: int) -> str | None:
        """A host's public captured graph, or the child's own capability namespace."""
        return None

    def serve_document(
        self,
        revision: int,
        version: int | None,
        answer: tuple[int, dict] | None = None,
    ) -> Response:
        """Serve one immutable document under the current delivery boundary, carrying
        the tab's first state answer for `revision` (`first_answer`), with the headers
        the runtime reads off it. A caller that read the page's state to choose the
        revision passes its answer. A document a page fetches for its markup, which the
        fetch says by naming the page, carries none."""
        artifact = executing(self.source.artifact(revision))
        delivery = self._delivery(artifact, revision)
        self.response_layer = artifact.registry["$layer"]["identity"]
        if "Leaf-Page" not in self.headers:
            status, body = answer or self.first_answer(revision)
            headers = {
                name: value
                for name, value in self._delivery_headers().items()
                if name.startswith("Leaf-")
            }
            delivery = replace(
                delivery, answer={"status": status, "headers": headers, "body": body}
            )
        return compose_served_document(artifact, revision, version, delivery)

    def first_answer(self, view_revision: int | None = None) -> tuple[int, dict]:
        """The status and body `GET /api/state` would answer a tab that holds nothing.
        A document carries a fault of that reading as it carries the reading, so the
        page still opens as authored and says what failed."""
        try:
            return 200, self.sent(self.page_state(view_revision))
        except Exception as error:
            self.record_fault(error)
            return 500, {"error": f"{type(error).__name__}: {error}"}

    def _delivery(self, artifact: RevisionArtifact, revision: int) -> Delivery:
        """How this transport delivers a document; a transport adds its own marks."""
        return document_delivery(
            artifact,
            page_dir=self.page_dir,
            source=self.source,
            server_id=self.server.server_id,
            release=self.release,
            page_root=self.page_root,
            asset_root=self._document_asset_root(revision),
            token=self.token,
            request_url=self.request.url,
        )

    def revision_resource(
        self, artifact: RevisionArtifact, logical: str, root: str
    ) -> Response | None:
        """One resource of a revision as its documents run it, addressed at `root`
        (`runtime_selection.executing`), or None for a path the revision lacks."""
        response, layer = revision_resource_response(
            artifact, logical, page_root=self.page_root, asset_root=root
        )
        self.response_layer = layer
        if response is not None:
            self.housekeeping = True
        return response

    def _get(self) -> Response:
        # A resource names its own layer, and a document load asks for hundreds.
        if (resource := serve_artifact_resource(self)) is not None:
            return resource
        self.response_layer = self._named_layer()
        return handle_get(self)

    @cached_property
    def _post_route(self) -> tuple[PostRoute, dict[str, str]] | None:
        """Match the path once after page selection, or to shape a selection fault."""
        for pattern, route in self.POST_ROUTES.items():
            if match := re.fullmatch(pattern, self.path):
                return route, match.groupdict()
        return None

    def _post(self) -> Response:
        if self._post_route is None:
            return self.not_found()
        route, arguments = self._post_route
        return route.answer(self, arguments)


class SampleEndpoint(PageEndpoint):
    """A normal child page authorized by its scoped, unguessable route."""

    def __init__(
        self,
        request: Request,
        server,
        *,
        parent: PageEndpoint,
        sample,
        path: str,
        asset_root: str | None,
        **binding,
    ) -> None:
        super().__init__(request, server, **binding)
        self.parent = parent
        self.sample = sample
        self.retained_samples = parent.retained_samples
        # The address inside the child, below the capability its parent matched.
        self.path = path
        self.asset_root = asset_root

    def authorized(self) -> bool:
        return True

    @property
    def samples(self) -> Samples:
        return self.sample.children

    def _document_asset_root(self, revision: int) -> str:
        return self.asset_root or super()._document_asset_root(revision)

    def sample_asset_root(self, revision: int) -> str | None:
        return self.asset_root

    def record_fault(self, error: Exception) -> None:
        # `_sample_request` builds this child, not the host that chose the parent's
        # class, so wherever the host keeps its copy of a fault is reachable from the
        # parent alone. Recording there also names the address the browser asked at
        # rather than the path inside the child, which is the request an operator
        # reading the fault is looking for.
        assert self.parent is not None
        self.parent.record_fault(error)

    def _delivery(self, artifact: RevisionArtifact, revision: int) -> Delivery:
        # Every child arrives inert, so its startup cannot take focus from the page;
        # the host releases it once it presents. Whether the child lays out as a block or
        # a window is its frame's to say (host/sample.js), which its bootstrap asks before
        # it paints.
        delivery = super()._delivery(artifact, revision)
        return replace(
            delivery,
            html_attributes={
                **delivery.html_attributes,
                "data-lf-sample": "",
                "inert": "",
            },
        )


def page_endpoint(
    page_dir: Path,
    token: str,
    page_snapshot=None,
    publication=None,
    endpoint: type[PageEndpoint] = PageEndpoint,
) -> partial[PageEndpoint]:
    """Bind one page, publication view, and key to the endpoint each request becomes.

    The preview reading is read once here rather than per request: it is a fact
    about the page this server was started over. So is whether this Leaf can serve
    that page at all: every one-page server, durable or temporary, passes here before
    it binds, and refuses, naming the repair, when the page has no layer record, or
    one this Leaf cannot serve (`registry.storage.layer_record`) or compose, or a log
    it can't read. The
    layer's identity is read with each answer instead (`http_routes.revision_layer`),
    so a package installed under the server reaches its tabs. Reading the page needs
    only its vocabulary (`layer.LayerVocabulary`), so this is where `server start`
    refuses a package sheet or module the document's first request would fail on. A
    snapshot serves the revision it froze, which its capture already judged
    (`page_snapshot.capture_page_snapshot`).
    The key has no default: every server over a page directory is reachable by
    whatever reached the machine, so there is no construction that should quietly go
    without one."""
    if page_snapshot is None:
        selected_layer(require_layer(page_dir), page_dir)
        with reading_page(page_dir):
            read_events(page_dir)
    return partial(
        endpoint,
        page_dir=page_dir,
        page_root=page_root(page_dir, token),
        token=token,
        preview=preview_metadata(page_dir),
        page_snapshot=page_snapshot,
        publication=publication,
    )


def page_app(endpoint, server):
    """The ASGI application one bound endpoint serves, on one server's behalf.

    Every request becomes its own `PageEndpoint` and nothing else: no state crosses
    between two of them. The routes are ordinary blocking code — page transactions,
    log reads, atomic writes — so they run on the serving loop's worker threads.
    Each answer completes, apart from the news stream a visible document holds open
    (`news.py`), which ends once the server begins to stop. The Leaf the server runs, and the browser runtime it serves, are read here, as
    it is built, rather than at its first request, after which its checkout may have
    moved on (`layer.running_leaf`, `runtime_selection.serving_runtime`).
    """

    server.samples = {}
    running_leaf()
    serving_runtime()

    async def app(scope, receive, send) -> None:
        if scope["type"] != "http":
            raise ValueError(f"leaf serves HTTP, not {scope['type']}")
        scope, forwarded_prefix = apply_loopback_proxy_headers(scope)
        answering = endpoint(Request(scope, receive), server)
        if forwarded_prefix:
            answering.page_root = forwarded_prefix + answering.page_root
        await answering(scope, receive, send)

    return app
