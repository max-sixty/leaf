"""A captured revision as one HTML file that opens offline.

Every export starts from one document (`_compose_offline`): the captured revision, a
state reading of the page, and addresses for its resources and the exporting Leaf's
runtime (`runtime_selection`), which reads that state. Neighboring live pages are
omitted: their access URLs grant machine-wide server access and have no place in an
offline record.

Most exports are read rather than operated, so by default the file is the page that
document draws (`static_document`): the host's browser boots the document once, its
resources answered from memory, and the file keeps the page's markup with each widget
in its current state, what each fold draws once opened, its images and fonts as data
URLs, and no script. It shows the same with scripts off, and it leaves out the
runtime, which is megabytes. With `runtime` the file is a bundle of the document and
everything it names (`export_document`), for a reader who should operate the widgets.

Widgets draw only in the browser, so a file without the runtime needs either a browser
at export time or a second, script-free renderer for every widget. A browser keeps one
renderer and asks nothing of a package; the host already supplies one for `page check
--render`. Its cost is that what a widget computes while drawing keeps the desktop
window it was drawn in (`render_probes.RENDER_VIEWPORT`): on a phone a chart shrinks to
fit rather than redrawing, and a contents list the runtime folds for a narrow window
stays open. The file's CSS adapts the rest to its reader's window and color scheme. A
renderer per widget would need no browser, but every package, a third party's too,
would have to keep it matching the first.

An export goes to people who shouldn't see what the user and the agent said to each
other, so the file holds the page and none of the conversation. Its reading is folded
from `_page_log`, the part of the log that changes the page, with no process facts
(`capture_page_snapshot`'s `process`). Threads, questions, tasks, the On lists, activity
and history are all readings of that log, so none of them has a message to carry, and
a new kind of event stays out until `_page_log` names it. A widget in a message can
bind a data source and an image can be attached to a message, so the file holds only
the data the page's own markup binds (`_page_data`) and the media that markup and data
name.

Two other designs were rejected. Embedding the threads and turning their surface
off hides the discussion from the page's reader and leaves it readable in the file's
source. Showing the threads read-only would put the discussion in front of
the same people.

The bundle's resource owner allocates one object URL per embedded body before handing
the composed document to the native HTML parser; Leaf's normal
runtime then boots from that document. The normal composer also supplies the
scripts-off record: authored text, layout and alt text, with an explanation that
embedded graphics, fonts and recordings require JavaScript. Media is
embedded in full, including recordings: no size cap silently removes content, and
the reported output byte count includes the base64 expansion.

A file under `page/` that the page links or frames is embedded as its author wrote it.
An HTML file is a document of its own there: it keeps its scripts, and what it names by
a relative address, such as its stylesheet, isn't found, since the file holds no folder.

Data is embedded beside media, not in the reading the composed document carries:
the sources' values are one gzipped JSON object, embedded as one file, so they cost
startup one request. The runtime decodes them when it reads the page's
state, as a served page's first state answer brings them (`runtime/state/context.js`). A
value inside the composed document would cross the bundle's JSON, the HTML parser
and the reading's JSON before any widget read it, escaped again at each JSON layer.
"""

from __future__ import annotations

import base64
import gzip
import hashlib
import json
import re
import uuid
from abc import ABC, abstractmethod
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass, replace
from itertools import count
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit

from leaf.base.files import (
    version_name,
    version_revisions,
)
from leaf.base.refusals import Refused
from leaf.pages.page_snapshot import capture_page_snapshot
from leaf.records.revisioning import activate_source, check_ahead
from leaf.records.transaction import PageTransaction
from leaf.serving.revision_delivery import (
    Delivery,
    DeliveryAddress,
    attribute_insertion,
    compose_document,
    delivered_resource,
    json_script,
    rebase_css,
    runtime_element,
    runtime_settings,
)
from leaf.serving.served_state.service import PageStateService
from leaf.source.data import data_of, read_data
from leaf.source.data_contracts import data_bindings
from leaf.source.registry.kernel import verb_writers
from leaf.source.render_probes import (
    RENDER_VIEWPORT,
    PageNotReady,
    open_render_page,
    wait_until_ready,
)
from leaf.source.revision_artifact import (
    Resource,
    RevisionArtifact,
    bind_imports,
    captured_imports,
    read_artifact,
    read_revision,
    script_modules,
)
from leaf.source.runtime_selection import executing
from leaf.source.structure import SourceDocument, source_index, splice
from leaf.source.styles import CssReading

ResourceReader = Callable[[str], Resource]

DRAWING = Path(__file__).with_name("static-export.js")
# Where the browser opens the page to draw it. An https origin is a secure context,
# as a file is, and `.invalid` never resolves, so a request the page makes beyond
# itself fails as it would offline. The address's path is `/`, so the drawing carries
# no local path, as the page's storage scope would from a file (`prepaint.js`).
DRAWING_ORIGIN = "https://leaf.invalid"
# Where the drawing finds each embedded body. `static-export.js` writes what the file
# still names here as a data URL.
DRAWING_EMBEDDED = f"{DRAWING_ORIGIN}/embedded/"


def _data_url(resource: Resource) -> str:
    return f"data:{resource.mime};base64,{base64.b64encode(resource.data).decode()}"


def _embedded_type(resource: Resource) -> str:
    """The type an embedded file is held under. Text that a link or a frame opens by
    itself states its encoding there, as the server's answer does
    (`http_assets.resource_response`), or the browser would guess one; a stylesheet is
    read in its page's."""
    alone = resource.mime.startswith("text/") and resource.mime != "text/css"
    return f"{resource.mime};charset=utf-8" if alone else resource.mime


def _data_body(values: dict) -> bytes:
    """The one embedded file holding every source's value (the module header), which
    the runtime reads (`offlineState` in `runtime/state/context.js`): a JSON object keyed by
    source, gzipped. Nothing compresses a file opened from disk or sent as an
    attachment, and gzip puts prose and code in the file at about 40% of their size,
    base64 included, where uncompressed base64 takes 133%. Level 6 packs within 1% of
    gzip's default 9 in a third to a half of the time."""
    return gzip.compress(
        json.dumps(values, ensure_ascii=False, separators=(",", ":")).encode(),
        compresslevel=6,
    )


@dataclass
class _CssFrame:
    """One stylesheet's unfinished rewrite in the resource traversal."""

    source: CssReading
    base: str
    references: Iterator[str]
    addresses: dict[str, str | None]
    parent_reference: str | None = None

    @classmethod
    def read(
        cls,
        source: CssReading,
        base: str,
        parent_reference: str | None = None,
    ) -> _CssFrame:
        addresses: dict[str, str | None] = {}
        rebase_css(source, base, lambda path: addresses.setdefault(path, path))
        return cls(source, base, iter(addresses), addresses, parent_reference)


def _fragment(address: str | None, reference: str) -> str | None:
    fragment = urlsplit(reference).fragment
    return (
        address + (f"#{fragment}" if fragment else "") if address is not None else None
    )


class _Assets(ABC):
    """Traverse the CSS resource graph with the delivery's embedding policy.

    Imports remain CSS imports with embedded stylesheet URLs: their namespaces,
    cascade layers, supports clauses, and media conditions retain browser semantics.
    Each imported sheet resolves its own URLs before it is embedded. A cyclic import
    becomes an empty sheet, matching the browser's cycle suppression.
    """

    def __init__(self, read: ResourceReader):
        self.read = read
        self.resources: dict[str, Resource] = {}

    @abstractmethod
    def embed(self, resource: Resource) -> str | None:
        """Embed a resource, or omit it from this delivery."""

    def resource(self, path: str) -> Resource:
        if path not in self.resources:
            resource = self.read(path)
            self.resources[path] = Resource(
                resource.data, resource.mime, resource.composed
            )
        return self.resources[path]

    def address(self, reference: str) -> str | None:
        located = urlsplit(reference)
        path = unquote(located.path)
        resource = self.resource(path)
        if resource.mime == "text/css":
            resource = Resource(self.stylesheet(path).encode("utf-8"), "text/css")
        return _fragment(self.embed(resource), reference)

    def css(self, css: CssReading, base: str) -> str:
        """Rewrite the CSS graph in depth-first order without recursive resource reads."""
        stack = [_CssFrame.read(css, base)]
        active = {base}
        while True:
            frame = stack[-1]
            reference = next(frame.references, None)
            if reference is not None:
                path = unquote(urlsplit(reference).path)
                resource = self.resource(path)
                if resource.mime == "text/css":
                    if path not in active:
                        active.add(path)
                        stack.append(
                            _CssFrame.read(
                                resource.css,
                                path,
                                parent_reference=reference,
                            )
                        )
                        continue
                    resource = Resource(b"", "text/css")
                frame.addresses[reference] = _fragment(self.embed(resource), reference)
                continue
            rewritten = rebase_css(
                frame.source, frame.base, frame.addresses.__getitem__
            )
            stack.pop()
            active.remove(frame.base)
            if not stack:
                return rewritten
            assert frame.parent_reference is not None
            stack[-1].addresses[frame.parent_reference] = _fragment(
                self.embed(Resource(rewritten.encode("utf-8"), "text/css")),
                frame.parent_reference,
            )

    def stylesheet(self, path: str) -> str:
        """A linked stylesheet's CSS, its own URLs embedded, to inline in its place."""
        resource = self.resource(path)
        if resource.mime != "text/css":
            raise ValueError(f"export stylesheet has MIME {resource.mime}: {path}")
        return self.css(resource.css, path)


class AssetInliner(_Assets):
    """Give each resource one embedded body and one document-lifetime URL."""

    def __init__(self, read: ResourceReader, prefix: str | None = None):
        super().__init__(read)
        self.embedded: dict[str, Resource] = {}
        self.prefix = prefix or f"urn:leaf-resource:{uuid.uuid4().hex}:"

    def embed(self, resource: Resource, *, identity: str | None = None) -> str:
        """One document-lifetime address for exact bytes and their MIME type.

        JavaScript modules pass their canonical logical path as `identity` so two
        distinct byte-identical files (each exporting a fresh object) keep distinct
        module identities offline while widget aliases still share one URL."""
        data = resource.data
        key = (
            (identity.encode("utf-8") + b"\0" if identity is not None else b"")
            + resource.mime.encode()
            + b"\0"
            + data
        )
        token = self.prefix + hashlib.sha256(key).hexdigest()
        self.embedded[token] = Resource(data, resource.mime)
        return token


class ReadableAssets(_Assets):
    """The same CSS graph with unavailable binary declarations omitted.

    Native authored text, alt text and CSS layout work without scripts. Captured
    images, fonts and recordings belong to the interactive allocator, so their
    attributes and CSS declarations have no fallback address and make no requests.
    Imported sheets use nested base64 data URLs, whose output grows with every
    import level even though traversal does not consume the Python call stack.
    """

    def embed(self, resource: Resource) -> str | None:
        return _data_url(resource) if resource.mime == "text/css" else None


def _module_urls(
    artifact: RevisionArtifact, document: SourceDocument, inliner: AssetInliner
) -> dict[str, str]:
    """Embed the module graph this file can reach, and no other module.

    The computed imports an exported page makes are widget modules, asked for only
    where the widget's tag stands in markup about to be upgraded (`lazyWidgetFor` in
    `runtime/records/widget-loader.js`). Offline that markup is the captured page, since the
    embedded reading never activates another revision and holds no message. Every
    other import is literal, so the runtime entry, the page's own modules, and the
    modules of the widgets its markup names close the graph: a page that draws no diff
    carries no diff renderer.
    """
    tags = {record["tag"] for record in document.lf_elements}
    required = {f"/widgets/{tag}.js" for tag in tags}
    aliases = {
        alias: source
        for alias, source in artifact.widget_aliases.items()
        if alias in required
    }
    pending: list[str] = ["/leaf.js", *aliases.values()]

    def enqueue(path: str) -> None:
        resolved = artifact.widget_aliases.get(path, path)
        if resolved in artifact.resources:
            if resolved != path:
                aliases[path] = resolved
            pending.append(resolved)

    for path in script_modules(document, []):
        resolved = artifact.widget_aliases.get(path, path)
        if (
            resolved in artifact.resources
            and artifact.resources[resolved].mime == "application/javascript"
        ):
            enqueue(path)
    urls = {}
    while pending:
        path = pending.pop()
        if path in urls:
            continue
        resource = artifact.resources[path]
        imports = list(captured_imports(resource.data, path, artifact.resources))
        for _, _, target in imports:
            enqueue(target)
        source = bind_imports(resource.data, imports, lambda path: f"leaf:{path}")
        urls[path] = inliner.embed(Resource(source, resource.mime), identity=path)
    return urls | {alias: urls[path] for alias, path in aliases.items() if path in urls}


# The fields an `activation` shares with the reply or stamp that put a revision live.
PUT_LIVE = (
    "id",
    "seq",
    "ts",
    "attention",
    "revision",
    "activation",
    "replaced",
    "restated",
)


def _page_log(events: list[dict]) -> list[dict]:
    """The log an export's reading folds (the module header): each action and report on
    a page widget (`verb_writers`), each undo of one, each stamp, which maps a version
    to its revision, and what each revision put
    live recorded of the one it replaced (`replaced_revisions`), such as the ranks it
    translated moves to, and the decisions it takes back.

    A widget in a message belongs to its thread, so the file leaves its actions
    out with the thread. A stamp's version note is the agent's words to the user, so a
    blank replaces it, since the record's schema requires text. A reply that put a
    revision live keeps only that record, as the `activation` a page read would have
    appended. The threads a revision moved (`moved`) go with the conversation. An
    event's `session` names the agent's session, and the page has no use for it.
    """
    widget_state = {
        event["id"]
        for event in events
        if event["kind"] in verb_writers() and event["meaning"]["scope"] == "page"
    }
    page_log = []
    for event in events:
        if event["kind"] == "version":
            event = {**event, "text": " "}
        elif "activation" in event:
            event = {
                **{key: event[key] for key in PUT_LIVE if key in event},
                "author": "page",
                "kind": "activation",
            }
        elif not (event["id"] in widget_state or event.get("undoes") in widget_state):
            continue
        page_log.append(
            {
                key: value
                for key, value in event.items()
                if key not in {"session", "moved"}
            }
        )
    return page_log


def _page_data(page_dir: Path, document: SourceDocument, registry: dict) -> dict:
    """The stored data the file holds (the module header): each source `document`
    binds, which leaves out a source only a message's widget or an earlier revision
    binds. A widget a page's script creates finds its source only if the page's markup
    binds it too."""
    bound = {source for *_, source in data_bindings(document.lf_elements, registry)}
    return data_of(read_data(page_dir, registry), bound)


def _page_file_fetch(resources: Mapping[str, str | None]) -> str:
    """The script that answers a page script's `fetch` of a file the page ships, by the
    path the page names it by (`/page/…`), from the copy the file carries, since no
    server is there to answer it (`http_routes._serve_page_file`)."""
    files = {path: url for path, url in resources.items() if path.startswith("/page/")}
    return runtime_element(
        "script",
        {},
        f"""{{
  const files = {json_script(files)};
  const {{ fetch }} = window;
  window.fetch = (input, init) => {{
    const page = typeof input === "string" && input.startsWith("/page/");
    const path = page && decodeURIComponent(
      new URL(input, "https://page.invalid").pathname);
    return fetch(files[path] ?? input, init);
  }};
}}""",
    )


def _compose_offline(
    artifact: RevisionArtifact,
    state: dict,
    revision: int,
    version: int | None,
    data_resources: Mapping[str, Resource],
    inliner: AssetInliner,
    modules: Mapping[str, str],
) -> str:
    """The captured revision's document as the normal runtime boots it without a host:
    `modules` addresses each module, and `inliner` every other body.

    The normal application publisher and widgets boot against the embedded authoritative
    reading, so the document needs nothing beyond those addresses wherever the page
    itself names no other server.
    """
    # The reading leaves out the values, which the data file holds (the module header).
    values = {
        source: reading["value"]
        for source, reading in state["data"]["sources"].items()
        if "value" in reading
    }
    state = {
        **state,
        "data": {
            **state["data"],
            "sources": {
                source: {key: item for key, item in reading.items() if key != "value"}
                for source, reading in state["data"]["sources"].items()
            },
        },
    }
    resources = {**artifact.resources, **data_resources}
    embedded_resources = {
        path: inliner.address(path)
        for path, resource in resources.items()
        if resource.mime not in {"application/javascript", "text/css"}
    }
    embedded_resources["/shadow.css"] = inliner.address("/shadow.css")
    embedded_resources["/registry.json"] = inliner.address("/registry.json")
    payload = json_script(
        {
            "state": state,
            "data": inliner.embed(Resource(_data_body(values), "application/gzip")),
            "resources": embedded_resources,
        }
    )

    # An authored module is addressed at the same embedded URL the import map gives
    # its `leaf:` name, so a page module is one instance however it is reached.
    def address(path):
        logical = unquote(urlsplit(path).path)
        return modules[logical] if logical in modules else inliner.address(path)

    return compose_document(
        artifact.html.decode("utf-8"),
        revision,
        version,
        executable=artifact.executable,
        resources=resources,
        registry=artifact.registry,
        delivery=Delivery(
            address=address,
            inline_stylesheet=inliner.stylesheet,
            head=_page_file_fetch(embedded_resources),
            import_map={
                "imports": {
                    f"leaf:{path}": url for path, url in sorted(modules.items())
                }
            },
            # The identity of the layer the revision runs under, which the runtime
            # holds the embedded registry and reading to (`transport/server-client.js`),
            # as it holds a served document's.
            runtime=runtime_settings(
                payload,
                layer=str(artifact.registry["$layer"]["identity"]),
                page_root="",
                entry="leaf:/leaf.js",
                probe="",
                declared={"type": "application/json", "data-lf-offline": True},
            ),
        ),
    )


def export_document(
    artifact: RevisionArtifact,
    document: SourceDocument,
    state: dict,
    revision: int,
    version: int | None,
    data_resources: Mapping[str, Resource],
) -> str:
    """Bundle one captured revision for Leaf's normal runtime without a host.

    `document` is that revision's parsed markup (`read_revision`); a page declaring a
    live sample is refused before this, by `cmd_export`.

    The import map is an address table: every module is the exact
    captured module with its parsed local imports rebound to ``leaf:`` names.
    The shared resource allocator gives each embedded module one object URL.
    """
    resources = {**artifact.resources, **data_resources}
    inliner = AssetInliner(resources.__getitem__)
    # Replacement markers belong to delivery, never to authored prose, state or CSS
    # strings. Reserve a fresh namespace absent from every text it will rewrite.
    authored_text = [
        artifact.html.decode(),
        json_script(state),
        *(
            resource.data.decode()
            for resource in artifact.resources.values()
            if resource.mime == "text/css"
        ),
    ]
    while any(inliner.prefix in text for text in authored_text):
        inliner.prefix = f"urn:leaf-resource:{uuid.uuid4().hex}:"
    composed = _compose_offline(
        artifact,
        state,
        revision,
        version,
        data_resources,
        inliner,
        _module_urls(artifact, document, inliner),
    )
    # Native attributes, inline styles, CSS imports and the runtime address table all
    # name the same tokens. Allocate their object URLs before this composed document
    # enters the HTML parser, so no consumer can fetch an unresolved reference.
    bundle = json_script(
        {
            "document": composed,
            "prefix": inliner.prefix,
            "resources": {
                token: {
                    "mime": _embedded_type(resource),
                    "base64": base64.b64encode(resource.data).decode(),
                }
                for token, resource in inliner.embedded.items()
            },
        }
    )
    readable = ReadableAssets(inliner.resource)
    bootstrap = artifact.resources["/runtime/base/offline-delivery.js"].data.decode()
    fallback = compose_document(
        artifact.html.decode("utf-8"),
        revision,
        version,
        executable=artifact.executable,
        resources=resources,
        registry=artifact.registry,
        delivery=Delivery(
            address=readable.address,
            inline_stylesheet=readable.stylesheet,
            html_attributes={"data-lf-export-pending": ""},
            head=(
                "<style>[data-lf-export-pending] body {visibility:hidden}</style>"
                "<noscript><style>[data-lf-export-pending] body {visibility:visible}</style></noscript>"
                f'<script type="application/json" data-lf-export>{bundle}</script>'
            ),
        ),
    )
    # The readable record is the outer document, not raw text inside a noscript
    # wrapper: authored noscript elements keep native semantics in both parser modes.
    body = SourceDocument(fallback).authoring.wrapper_tags["body"][1]
    note = (
        '<noscript><p role="note">This file needs JavaScript to display embedded '
        "images, fonts, and recordings. The captured text is shown below.</p></noscript>"
    )
    # The bootstrap opens the body, after the head's stylesheets, so the parser runs it
    # once they have loaded: Firefox lays out a document whose stylesheets are still
    # loading when `document.open()` retires it, and warns that it did.
    return fallback[:body] + note + f"<script>{bootstrap}</script>" + fallback[body:]


def _addressed(document: SourceDocument) -> str:
    """`document`'s markup with an id on each heading and each `hgroup` that has none. A
    contents list takes an entry to one or the other (`sourceDestinationFor`, lf-toc.ts),
    linking to it by its id and scrolling to one without an id by script, which the
    default file leaves out."""
    taken = set(document.all_ids)
    ids = (name for n in count(1) if (name := f"heading-{n}") not in taken)
    index = source_index(document.html)
    edits = []
    for element in document.tree.select("h1, h2, h3, h4, h5, h6, hgroup"):
        if element.attrs.get("id") or element.closest("template"):
            continue
        at = attribute_insertion(element, index)
        edits.append((at, at, f' id="{next(ids)}"'))
    return splice(document.html, edits)


def static_document(
    artifact: RevisionArtifact,
    state: dict,
    revision: int,
    version: int | None,
    data_resources: Mapping[str, Resource],
) -> str:
    """The page the captured revision draws, as one file with no script.

    The host's browser, started while the page's document is composed
    (`_compose_offline`), opens it with each module and embedded body answered from
    memory, at the fixed desktop window (`render_probes.RENDER_VIEWPORT`), and waits
    until the page is ready, as any reader outside it does. It then opens the page's
    folds, waiting again after each round, until a round finds none, closes them again,
    and once the page is ready once more serializes what it drew (`static-export.js`).
    Refused where the host has no browser, or the page cannot start, since there is
    then no drawing to keep."""
    from leaf.pages.render_check.command import NoBrowser, starting_browser

    resources = {**artifact.resources, **data_resources}
    inliner = AssetInliner(resources.__getitem__, DRAWING_EMBEDDED)

    def at(path: str) -> str:
        # A link or a frame can name a page's own script, which the file then embeds.
        root = DRAWING_ORIGIN + ("/embedded" if path.startswith("/page/") else "")
        return DeliveryAddress(root, root)(path)

    scripts = [
        path
        for path, resource in artifact.resources.items()
        if resource.mime == "application/javascript"
    ]
    modules = {path: at(quote(path)) for path in (*scripts, *artifact.widget_aliases)}

    def answer(route) -> None:
        url = route.request.url.partition("#")[0]
        path = unquote(urlsplit(url).path).removeprefix("/embedded")
        if path == "/":
            route.fulfill(body=composed, content_type="text/html")
            return
        resource = inliner.embedded.get(url)
        if resource is None and url == at(quote(path)):
            resource = delivered_resource(
                artifact, path, lambda named: f"leaf:{unquote(named)}"
            )
        if resource is None:
            route.abort("namenotresolved")
            return
        body, kind = resource.data, _embedded_type(resource)
        # The browser asks for each range of a recording to the recording's end.
        if asked := re.fullmatch(
            r"bytes=(\d+)-", route.request.headers.get("range", "")
        ):
            start, size = int(asked[1]), len(body)
            span = {"Content-Range": f"bytes {start}-{size - 1}/{size}"}
            route.fulfill(
                status=206, body=body[start:], content_type=kind, headers=span
            )
        else:
            route.fulfill(body=body, content_type=kind)

    def draw(browser) -> str:
        page = open_render_page(browser, viewport=RENDER_VIEWPORT)
        page.add_init_script(path=DRAWING)
        page.route(f"{DRAWING_ORIGIN}/**", answer)
        page.goto(f"{DRAWING_ORIGIN}/", wait_until="load")
        wait_until_ready(page, fixed_server=True)
        while page.evaluate("globalThis.__leafStaticExport.unfold()"):
            wait_until_ready(page, fixed_server=True)
        page.evaluate("globalThis.__leafStaticExport.refold()")
        wait_until_ready(page, fixed_server=True)
        return page.evaluate("globalThis.__leafStaticExport.document()")

    try:
        with starting_browser() as run:
            composed = _compose_offline(
                artifact, state, revision, version, data_resources, inliner, modules
            )
            drawn, _ = run(draw)
    except NoBrowser as error:
        raise Refused(
            f"An export draws the page in a browser, and {error} "
            "`--runtime` exports the page with Leaf's runtime, which needs none."
        ) from error
    except PageNotReady as error:
        raise Refused(f"The page didn't draw: {error}") from error
    return drawn


def cmd_export(
    page_dir: Path,
    out: Path,
    version: int | None,
    *,
    draft: bool = False,
    runtime: bool = False,
) -> dict:
    """Export the selected stamp, or the valid saved source with `draft`, as the page
    it draws, or with `runtime` as the bundle that draws it (the module header).

    Draft export activates source through the same check as a live page, preserving
    decisions and moving threads without adding a version checkpoint. Selection and the
    authoritative snapshot share one page transaction. The file has no host command
    or transport capability, and no conversation (the module header).
    """
    if draft and version is not None:
        raise Refused("--draft and --version cannot be used together")
    if draft:
        check_ahead(page_dir)
    with PageTransaction(page_dir) as page:
        if draft:
            activation = activate_source(page_dir, transaction=page)
            if activation.error:
                raise Refused(activation.error)
            revision = activation.revision
            assert revision is not None
            url = "/"
        else:
            stamped = version_revisions(page.events)
            if not stamped:
                raise Refused(
                    f"{page_dir} has no stamped version to export; "
                    "use --draft for the saved source or run `leaf page stamp` first"
                )
            version = max(stamped) if version is None else version
            if version not in stamped:
                raise Refused(
                    f"v{version} is not stamped — stamped: "
                    + ", ".join(f"v{v}" for v in stamped)
                )
            revision = stamped[version]
            url = f"/versions/{version_name(version)}"
        document = read_revision(page_dir, revision).document
        if document.samples:
            raise Refused(
                "Live samples need a server, so a page that declares one "
                "cannot be exported."
            )
        artifact = executing(read_artifact(page_dir, revision))
        snapshot = capture_page_snapshot(
            page_dir,
            document,
            revision,
            url=url,
            artifact=artifact,
            transaction=page,
            process=False,
            log=_page_log(page.events),
            data=_page_data(page_dir, document, artifact.registry),
        )
    state = PageStateService(
        page_dir,
        source=snapshot,
    ).page_state(revision)
    if runtime:
        html = export_document(
            artifact, document, state, revision, version, snapshot.data_resources
        )
    else:
        html = static_document(
            replace(artifact, html=_addressed(document).encode()),
            state,
            revision,
            version,
            snapshot.data_resources,
        )

    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(html, encoding="utf-8-sig")
    return {
        "file": str(out),
        "version": version,
        "revision": revision,
        "bytes": out.stat().st_size,
    }
