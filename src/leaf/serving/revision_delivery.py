"""Deliver a revision's documents and resources for the host serving them.

A document and the resources it names use logical page paths: `/page/…` for the
author's files, `/media/…` for the page's images, and the layer's own files at the
root (`/icon.svg`, `/runtime/…`). The resources are the revision's capture with the
delivering Leaf's runtime beside it (`runtime_selection.executing`), which every
caller here is handed. Every host delivers the same bytes under an address of its
own — an HTTP server beneath a revision's URL, a published site beneath
a release, an offline export through object URLs or from memory (`exporting`) — so
each host passes one `address` function, from a logical path to the URL it serves that
path at, and the walks below apply it. HTML source spans preserve prose and unrelated attributes,
JavaScript rewriting names only parsed imports, and CSS rewriting names only the URLs
`rewrite_css` reads. Nothing reads a document or a resource as text.

Over HTTP, media is the page's and everything else a document names is its revision's
(`DeliveryAddress`). `media/` holds content-addressed images shared across revisions;
the page root serves them in every host, and the runtime resolves the media a message
or a widget names against that same root (`runtime/records/media.js`). The layer's own module
graph imports rooted paths (`/runtime/…`, `/vendor/…`, `/widgets/…`), which the
document's import map sends to where its revision's resources answer
(`layer_import_map`), so layer modules are served as they are held.

A document is delivered once, by `compose_document`, whoever delivers it: the HTTP
server and the static live shell, and a standalone export. A host states what it adds
as a `Delivery` value, and the composer writes every document the same way, rewriting
inline `<script type="text/plain">` data bodies to `<pre>` (`rebase_document`).
The browser runtime paints registry and layout marks (`declared-marks.ts`) when it
mounts the page.
"""

import base64
import html
import json
import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Literal
from urllib.parse import quote, unquote, urlsplit

import turbohtml

from leaf.base.schema import BROWSER_DIRS, LAYER_TOP_FILES, MEDIA_DIR, RENDER_PROBES_DIR
from leaf.source.layer import DOCUMENT_LAYER_ORDER
from leaf.source.registry.contract import authored_inert, body_is_data, holds_for
from leaf.source.registry.kernel import kernel_marks
from leaf.source.resource_urls import authored_imports, dependency_reference
from leaf.source.revision_artifact import Resource, RevisionArtifact, bind_imports
from leaf.source.structure import (
    SourceDocument,
    annotation_mode,
    data_body_text,
    delivered_tree,
    element_attrs,
    is_plain_text_script_attrs,
    layout_boxes,
    layout_names,
    page_layout,
    rel_tokens,
    rewrite_attribute_references,
    script_kind,
    source_index,
    splice,
    view_members,
)
from leaf.source.styles import CssReading, read_css, rewrite_css

# From a page-local URL (path and suffix) to its delivery URL, or None if unavailable.
Address = Callable[[str], str | None]

# The paths of a page's namespace a document or resource may name: the author's files,
# the page's media, and the layer. The API and the page's documents are the runtime's
# and the server's to address, never an authored reference's.
_PAGE_PATH = re.compile(
    "/(?:"
    + "|".join(
        [f"(?:page|{MEDIA_DIR}|{'|'.join(BROWSER_DIRS)})/.+"]
        + [re.escape(name) for name in LAYER_TOP_FILES]
    )
    + ")"
)


def page_path(reference: str, base: str) -> tuple[str, str] | None:
    """The logical page path `reference` names from `base`, and the suffix it keeps.

    None for a reference that does not name the page: one to another origin, a
    `data:` URL, a fragment of this document, or a path outside the page's namespace.
    The suffix is the query and fragment, which travel with the path to its address.
    """
    if not reference:
        return None
    located = dependency_reference(reference, base)
    if located is None or not _PAGE_PATH.fullmatch(located[0]):
        return None
    return located


def _attributes(attributes: Mapping[str, str | Literal[True] | None]) -> str:
    """Attributes to write in a start tag, each value escaped: `True` writes the name
    alone, and `None` leaves the attribute out."""
    return "".join(
        f" {name}" if value is True else f' {name}="{html.escape(value, quote=True)}"'
        for name, value in attributes.items()
        if value is not None
    )


def attribute_insertion(element, index) -> int:
    """Insert after the tag name, never inside an unquoted trailing attribute."""
    start = element.source_location.start_tag
    return index(start.start_line, start.start_col) + 1 + len(element.tag)


def _raw_text(tag: str, text: str) -> str:
    """`text` to write inside a `tag` element whose content the parser reads raw, a
    script or a style, where `</tag` would otherwise end the element."""
    return re.sub(rf"</{tag}", rf"<\\/{tag}", text, flags=re.IGNORECASE)


def runtime_element(
    tag: str, attributes: Mapping[str, str | Literal[True] | None], body: str = ""
) -> str:
    """An element a host adds to a document it delivers, marked `data-lf-runtime` as
    delivery's own: the runtime reads past it as no part of the author's page, and a
    revision arriving at an open document brings the author's head across without it.
    Attribute values are escaped (`_attributes`), and a script's or style's `body`
    cannot end its element early (`_raw_text`); a JSON body comes from `json_script`,
    which also keeps a comment opener out. A `meta` or `link` is void and takes none.
    """
    opening = f"<{tag}{_attributes({**attributes, 'data-lf-runtime': True})}>"
    if tag in {"meta", "link"}:
        return opening
    return f"{opening}{_raw_text(tag, body)}</{tag}>"


def runtime_settings(
    body: str,
    *,
    layer: str,
    page_root: str,
    entry: str,
    probe: str,
    declared: Mapping[str, str | Literal[True] | None],
) -> str:
    """The script that says how a host delivered a document (`runtime/state/context.js`):
    the identity of the layer it runs under, its page root, the runtime entry, which
    is the seam a harness finds either delivery by, and the registry probe, beside
    what the host `declared` of its own. A served document's runs `bootstrap.js`; an
    export's holds its payload as JSON (`data-lf-offline`)."""
    return runtime_element(
        "script",
        {
            **declared,
            "data-lf-layer": layer,
            "data-lf-page-root": page_root,
            "data-lf-entry": entry,
            "data-lf-probe": probe,
        },
        body,
    )


def _rebase(reference: str, base: str, address: Address) -> str | None:
    located = page_path(reference, base)
    if located is None:
        return reference
    path, suffix = located
    return address(quote(path, safe="/") + suffix)


def rebase_css(sheet: CssReading, base: str, address: Address) -> str:
    """Re-address every URL a stylesheet at `base` loads, the rest byte-for-byte."""
    return rewrite_css(sheet, lambda reference: _rebase(reference, base, address))


def rebase_module(data: bytes, base: str, address: Address) -> bytes:
    """Re-address every literal import of an authored module at `base`."""
    return bind_imports(
        data,
        authored_imports(data, base),
        lambda path: address(quote(path, safe="/")),
    )


def rebase_document(
    source: str,
    address: Address,
    *,
    registry: Mapping | None = None,
    inline_stylesheet: Callable[[str], str] | None = None,
) -> str:
    """Deliver the widget bodies, resource references and declared shadow roots of an
    HTML document.

    An unavailable address removes the attribute, or the whole `source` element whose
    `src` or `srcset` it was; unavailable executable delivery removes script elements.
    CSS omits only declarations that load unavailable assets.
    The references are an authored script's `src` and its literal imports, every URL
    `attribute_references` reads, and the URLs of each `style` element and attribute
    — in the document and in each declarative shadow root it serializes. Authored
    prose is also the anchorable record, so a route-looking phrase in text stays
    byte-for-byte what the revision holds.

    Each declared shadow root (`<template shadowrootmode>`) is delivered open, whatever
    mode its author wrote. The runtime draws a root, leaves keys to its fields and keeps
    the words typed in them only where it can see into the root, and on a Leaf page the
    scripts a closed root would keep out are the author's own.

    `inline_stylesheet`, for a host that embeds its stylesheets, takes a linked
    stylesheet's logical path and returns its CSS, which replaces the link as a
    `style` element keeping the link's media, title, and runtime mark.
    """
    tree = delivered_tree(source)
    index = source_index(source)
    edits = []

    def span(location) -> tuple[int, int]:
        return (
            index(location.start_line, location.start_col),
            index(location.end_line, location.end_col),
        )

    def rebase(reference: str) -> str | None:
        return _rebase(reference, "/index.html", address)

    for element in tree.find_all(True):
        location = element.source_location
        if location is None:
            continue
        attrs = element_attrs(element)
        tag = element.tag
        if (
            tag == "script"
            and registry
            and location.end_tag is not None
            and is_plain_text_script_attrs(attrs)
            and isinstance(parent := element.parent, turbohtml.Element)
            and body_is_data(registry.get(parent.tag, {}))
            # Samples deliver their own documents. Leave inert templates and shadow
            # roots as the author wrote them.
            and element.closest("template") is None
            and element.closest("html") is not None
        ):
            # HTML drops the first newline in <pre>. Keep every newline in the data.
            start = span(location.start_tag)[0]
            end = span(location.end_tag)[1]
            text = html.escape(data_body_text(element), quote=False)
            edits.append((start, end, f"<pre>\n{text}</pre>"))
            continue
        if tag == "script" and address("/leaf.js") is None:
            start = span(location.start_tag)[0]
            end = span(location.end_tag or location.start_tag)[1]
            edits.append((start, end, ""))
            continue
        stylesheet = tag == "link" and "stylesheet" in rel_tokens(attrs)
        if (
            stylesheet
            and inline_stylesheet is not None
            and (located := page_path(attrs.get("href", ""), "/index.html"))
        ):
            # Preserve stylesheet declarations, such as its media and data attributes;
            # only the linked resource's address and fetch mechanism disappear.
            kept = _attributes(
                {
                    name: value
                    for name, value in attrs.items()
                    if name not in {"rel", "href", "crossorigin", "integrity"}
                }
            )
            css = _raw_text("style", inline_stylesheet(located[0]))
            start, end = span(location.start_tag)
            edits.append((start, end, f"<style{kept}>{css}</style>"))
            continue
        # An opaque sample shares this native delivery. CORS keeps its local
        # sheets readable by the CSSOM owners; a no-CORS link would paint but
        # deny Leaf's layout readings. Same-origin pages
        # retain their ordinary credentials, and external authored links stand.
        if (
            stylesheet
            and "crossorigin" not in attrs
            and page_path(attrs.get("href", ""), "/index.html") is not None
        ):
            at = attribute_insertion(element, index)
            edits.append((at, at, ' crossorigin="anonymous"'))
        if tag == "source" and any(
            name in attrs
            and rewrite_attribute_references(tag, name, attrs[name], rebase) is None
            for name in ("src", "srcset")
        ):
            # A source element stands only for the resource it names; one left
            # without it is a failed candidate Firefox warns about.
            edits.append((*span(location.start_tag), ""))
            continue
        for name, value in attrs.items():
            if name == "style":
                delivered = rebase_css(read_css(value, True), "/index.html", address)
            elif tag == "script" and name == "src":
                delivered = rebase(value)
            elif tag == "template" and name == "shadowrootmode":
                delivered = "open" if value.lower() in {"open", "closed"} else value
            else:
                delivered = rewrite_attribute_references(tag, name, value, rebase)
            if delivered != value:
                start, end = span(location.attrs[name])
                edits.append(
                    (
                        start,
                        end,
                        f'{name}="{html.escape(delivered, quote=True)}"'
                        if delivered is not None
                        else "",
                    )
                )
        if tag in {"script", "style"} and location.end_tag is not None:
            start = index(location.start_tag.end_line, location.start_tag.end_col)
            end = index(location.end_tag.start_line, location.end_tag.start_col)
            body = source[start:end]
            if tag == "style":
                delivered = rebase_css(read_css(body), "/index.html", address)
            elif script_kind(attrs) in {"module", "classic"} and not attrs.get("src"):
                delivered = rebase_module(
                    body.encode("utf-8"), "/index.html", address
                ).decode("utf-8")
            else:
                continue
            if delivered != body:
                edits.append((start, end, delivered))

    return splice(source, edits)


# The elements that take typing or a press.
_CONTROLS = frozenset({"button", "input", "select", "textarea"})

# Shows every view to a reader whose browser runs no script, since nothing opens one.
_ALL_VIEWS = (
    "<noscript><style>[data-lf-view][hidden] { display: block !important; }"
    "</style></noscript>"
)


def _body_span(doc: SourceDocument) -> tuple[int, int]:
    """Where the markup `<body>` holds starts and ends in `doc`."""
    end = len(doc.html)
    for tag in ("body", "html"):
        element = doc.tree.find(tag)
        if element and (location := element.source_location) and location.end_tag:
            end = doc.offsets(location.end_tag)[0]
            break
    return doc.authoring.wrapper_tags["body"][1], end


def _layout_marks(doc: SourceDocument, registry: Mapping) -> dict[int, dict[str, str]]:
    """The marks Leaf's stylesheets lay out the body's blocks by, keyed by where each
    element starts: a widget's declarations (`$marks`), the page's Layout boxes, and
    each flow with the room the blocks standing in it reach. The runtime paints the
    same ones (`browser/runtime/readings/declared-marks.ts`)."""

    def start(element) -> int | None:
        location = getattr(element, "source_location", None)
        return location and doc.offsets(location.start_tag)[0]

    marks: dict[int, dict[str, str]] = {}
    rooms: dict[int | None, set[str]] = {}
    # Backwards, so what stands in a flow comes before the flow.
    for element in reversed(doc.tree.select("body *")):
        if (at := start(element)) is None:
            continue
        attrs = element_attrs(element)
        entry = registry.get(element.tag, {}) if "-" in element.tag else {}
        painted = {}
        for key, mark in kernel_marks().items():
            value = holds_for(attrs, entry.get(key))
            if authored := mark.get("authored"):
                inert = authored_inert(key, entry, attrs, content=element.tag != "main")
                value = attrs.get(authored, value) if inert is None else None
            if value is not None and value is not False:
                painted[mark["attribute"]] = value if isinstance(value, str) else ""
        if (
            element.tag in {"section", "article", "details", "figure"}
            and "data-lf-space" not in painted
            and not layout_names(element)
        ):
            painted["data-lf-flow"] = ""
        room = painted.get("data-lf-space")
        if "data-lf-flow" in painted:
            if reached := rooms.get(at):
                room = "available" if "available" in reached else "wide"
                painted["data-lf-reach"] = room
        elif room is None and element.tag in {"pre", "table"}:
            room = "content"
        if room is not None:
            rooms.setdefault(start(element.parent), set()).add(room)
        marks[at] = painted
    for box in layout_boxes(doc, registry):
        marks[start(box)]["data-lf-layout-box"] = ""
    return marks


def standing_copy(doc: SourceDocument, registry: Mapping, entry: str) -> str:
    """The markup `doc`'s body holds, to show until the runtime draws the page.

    A template shows nothing, so without this copy a reader sees an empty page until the
    runtime has loaded and drawn. The runtime takes the copy away as it draws the page
    (`browser/runtime/document-root.ts`, `mountDocument`), and a page that can't start
    keeps it. It runs no script, since the runtime runs the page's own, and its controls
    are disabled and look it, since nothing typed or pressed in it would reach the page
    that replaces it.

    The runtime's `entry` follows the copy as an async module, so the document has parsed
    whenever it runs and doesn't wait for it. A browser goes to the address's fragment as
    the parse ends, which a deferred module holds back: the browser then took a reader
    who had scrolled on back to the section, once the runtime had loaded.

    What the page shows here has to stand where the runtime will draw it, so the copy
    wears the marks that change its layout (`_layout_marks`): a set of views shows its first, as
    its loading view does (`browser/runtime/host/widget-seat.ts`, `drawLoadingAuthored`),
    and a link to another site keeps the room of its arrow
    (`browser/runtime/base/links.ts`)."""
    start, end = _body_span(doc)
    edits: list[tuple[int, int, str]] = []
    marks: dict[int, dict[str, str | Literal[True]]] = {}
    layout = _layout_marks(doc, registry)

    def mark(element, **attributes: str | Literal[True]) -> None:
        if element.source_location is not None:
            opens = doc.offsets(element.source_location.start_tag)[0]
            at = opens - start + len(f"<{element.tag}")
            marks.setdefault(at, {}).update(
                {name.replace("_", "-"): value for name, value in attributes.items()}
            )

    for element in doc.tree.find_all(True):
        location = element.source_location
        if location is None:
            continue
        opens = doc.offsets(location.start_tag)[0]
        if not start <= opens < end or element.closest("template") is not None:
            continue
        if element.tag == "script":
            closes = doc.offsets(location.end_tag or location.start_tag)[1]
            edits.append((opens - start, closes - start, ""))
            continue
        mark(element, **layout.get(opens, {}))
        if element.tag in _CONTROLS:
            mark(element, disabled=True)
        if "contenteditable" in element.attrs:
            mark(element, inert=True)
        if (
            element.tag == "a"
            and urlsplit(element_attrs(element).get("href", "")).scheme
            in {"http", "https"}
            and element.text.strip()
        ):
            mark(element, data_lf_external=True)
        if members := view_members(element.tag, registry):
            views = [
                child
                for child in element.children
                if isinstance(child, turbohtml.Element) and child.matches(members)
            ]
            mark(element, data_lf_standing=True)
            for at, view in enumerate(views):
                mark(view, data_lf_view=True, **({"hidden": True} if at else {}))
    edits += [(at, at, _attributes(added)) for at, added in marks.items()]
    return (
        _ALL_VIEWS
        + splice(doc.html[start:end], edits)
        + runtime_element("script", {"type": "module", "async": True, "src": entry})
    )


def wrap_source_template(doc: SourceDocument, copy: str = "") -> str:
    """Wrap authored body markup and executable head scripts inside `<template id="lf-source">`.

    The runtime mounts one Effect UI tree from `<template id="lf-source">.content` and
    then runs authored scripts into `<head>` in document order once the first draw commits.
    Data blocks (`application/json`, `importmap`, `speculationrules`), `nomodule` scripts,
    and Leaf's own `data-lf-runtime` scripts stay in `<head>` untouched. The page's
    `standing_copy`, where the host shows one, follows the template.
    """
    source = doc.html
    tree = doc.tree
    moved_scripts: list[str] = []
    edits: list[tuple[int, int, str]] = []
    for element in tree.find_all("script"):
        location = element.source_location
        if (
            location is None
            or element.closest("head") is None
            or element.closest("template") is not None
        ):
            continue
        attrs = element_attrs(element)
        if (
            "data-lf-runtime" in attrs
            or "nomodule" in attrs
            or script_kind(attrs) not in {"module", "classic"}
        ):
            continue
        start = doc.offsets(location.start_tag)[0]
        end = doc.offsets(location.end_tag or location.start_tag)[1]
        moved_scripts.append(source[start:end])
        edits.append((start, end, ""))
    open_at, close_at = _body_span(doc)
    opening = '<template id="lf-source">' + "".join(moved_scripts)
    closing = "</template>" + copy
    if open_at == close_at:
        edits.append((open_at, open_at, opening + closing))
    else:
        edits.append((open_at, open_at, opening))
        edits.append((close_at, close_at, closing))
    return splice(source, edits)


def unwrap_source_template(source: str) -> str:
    """Remove the `<template id="lf-source">...</template>` wrapper added by
    `wrap_source_template`, and the copy that can follow it, so HTML parsers (such as
    `SourceDocument`) index the authored body directly."""
    doc = SourceDocument(source)
    template = doc.tree.find("template", id="lf-source")
    if template is None or template.source_location is None:
        return source
    location = template.source_location
    if location.end_tag is None:
        return source
    return splice(
        source,
        [
            (*doc.offsets(location.start_tag), ""),
            (doc.offsets(location.end_tag)[0], _body_span(doc)[1], ""),
        ],
    )


@dataclass(frozen=True)
class DeliveryAddress:
    """Where an HTTP host serves each logical path of one revision's document.

    Media is the page's own and answers at the page root. Every other path is the
    revision's and answers beneath `asset_root`, where its capture is served.
    """

    page_root: str
    asset_root: str

    def __call__(self, path: str) -> str:
        located = urlsplit(path)
        root = (
            self.page_root
            if located.path.startswith(f"/{MEDIA_DIR}/")
            else self.asset_root
        )
        suffix = ("?" + located.query if located.query else "") + (
            "#" + located.fragment if located.fragment else ""
        )
        return root.rstrip("/") + quote(unquote(located.path), safe="/") + suffix


def layer_import_map(asset_root: str) -> dict:
    """Send the layer's rooted module imports to the revision serving them.

    Every layer module names its dependencies by rooted path, as the layer lays them
    out. The map rebinds each directory for the whole document, so a module keeps its
    bytes wherever the revision is served, and a page module or a render probe
    importing `/runtime/widget-api.js` reaches the runtime's own instance.
    """
    root = asset_root.rstrip("/")
    # Server-owned passive checks must read this document's runtime instance too,
    # and are served beside it.
    return {
        "imports": {
            f"/{name}/": f"{root}/{name}/"
            for name in (*BROWSER_DIRS, RENDER_PROBES_DIR)
        }
    }


def deliver_resource(
    resource: Resource,
    logical_path: str,
    address: Address,
) -> Resource:
    """Address one captured resource, including a page widget served under an alias.

    A stylesheet's URLs and an authored module's imports are re-addressed; a layer
    module keeps its bytes, since the import map addresses its imports. A page widget
    served through ``widgets/<tag>.js`` must pass its module path here
    (``/page/widgets/<tag>.js``), which is the base of its authored imports.
    """
    if resource.mime == "application/javascript" and logical_path.startswith("/page/"):
        return Resource(
            rebase_module(resource.data, logical_path, address),
            resource.mime,
        )
    if resource.mime == "text/css":
        return Resource(
            rebase_css(resource.css, logical_path, address).encode("utf-8"),
            resource.mime,
        )
    return resource


def delivered_resource(
    artifact: RevisionArtifact, logical_path: str, address: Address
) -> Resource | None:
    """One resource as an HTTP or static host serves it, including widget aliases.

    Aliases re-export the addressed captured implementation rather than copying
    its module: loading either path then shares one module instance. Ordinary
    resources are rebased against their own captured path, and a missing path
    remains absent for the transport to report.
    """
    source = artifact.widget_aliases.get(logical_path, logical_path)
    if source != logical_path:
        target = json.dumps(address(source))
        return Resource(
            f"export * from {target};\nexport {{ default }} from {target};\n".encode(),
            "application/javascript",
        )
    resource = artifact.resources.get(source)
    if resource is None:
        return None
    return deliver_resource(resource, source, address)


def delivery_identity(revision: int, version: int | None, executable: str) -> str:
    """State which revision a delivered document is, and what it is made of.

    A later revision reaches an open document as a state reading. The executable
    digest says whether this document can take that revision on at all: a running
    document evaluates a module graph once and
    defines an element once, so new bytes behind either need a fresh one.

    Every delivered document carries this (`compose_document`). A document that says
    part of it is a document the next reader of the contract has to guess about.
    """
    named = {
        "lf-revision": str(revision),
        "lf-executable": executable,
        **({"lf-version": str(version)} if version is not None else {}),
    }
    return "".join(
        runtime_element("meta", {"name": name, "content": content})
        for name, content in named.items()
    )


def json_script(value) -> str:
    """Serialize inert JSON that cannot end or reshape the script element holding it.

    `</script` ends the element and `<!--` opens a comment the parser then reads the
    rest of the document inside, so no `<` survives: escaped, it is the same JSON and
    the same string once parsed.
    """
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace(
        "<", "\\u003c"
    )


def delivery_sheets(
    resources: Mapping[str, Resource], address: Address, document: SourceDocument
) -> str:
    """Carry the selected layer's adopted sheets, with their own text and addressed URLs.

    `runtime/base/stylesheets.js` constructs these synchronously while it evaluates, so
    every document running the layer carries their text without a request or await.
    Shared chrome and marks are always present; the physical annotation chrome is
    absent in page mode. The chrome ends with the packages' restyling of it (`/chrome.css`,
    `layer.chrome_restyle`). The browser constructs only the sheets this carrier
    actually holds.

    The runtime's own chrome rules carry what they name inline, as data URLs: the
    layer's mark, which the Leaf icon masks with, a package's replacement included.
    Inline, the Leaf icon is drawn in the first frame the panel mounts without an extra
    round trip; a preload of the mark missed when a script outside the page's own
    world, such as a test driver's or an extension's, styled it first.
    """

    def text(path, address=address):
        return rebase_css(resources[path].css, path, address)

    def inline(path):
        resource = resources[unquote(path)]
        return f"data:{resource.mime};base64,{base64.b64encode(resource.data).decode()}"

    sheets: dict = {
        "chrome": text("/runtime/chrome.css", inline) + text("/chrome.css"),
        "marks": text("/runtime/marks.css"),
    }
    if annotation_mode(document) == "overlay":
        sheets["annotations"] = text(
            "/runtime/annotations/annotation-overlay/annotation-chrome.css"
        )
    return runtime_element(
        "script",
        {"type": "application/json", "data-lf-sheets": True},
        json_script(sheets),
    )


def delivery_prelude(
    document: SourceDocument,
    revision: int,
    version: int | None,
    executable: str,
) -> str:
    """Declare encoding, a device-width viewport, and immutable Leaf identity.

    Authors can supply their own viewport. Otherwise every delivery starts at the
    device width, so a phone uses responsive layout instead of a scaled desktop page.
    Edge-to-edge layout lets the chrome use the device's safe-area insets, and
    ``interactive-widget=resizes-content`` requests layout resizing above the
    on-screen keyboard on supporting browsers.
    """
    viewport = (
        ""
        if any(
            meta["name"].lower() == "viewport"
            for meta in document.authoring.named_metas
        )
        else runtime_element(
            "meta",
            {
                "name": "viewport",
                "content": (
                    "width=device-width, initial-scale=1, viewport-fit=cover, "
                    "interactive-widget=resizes-content"
                ),
            },
        )
    )
    return (
        runtime_element("meta", {"charset": "utf-8"})
        + delivery_identity(revision, version, executable)
        + viewport
    )


@dataclass(frozen=True)
class Delivery:
    """What one host writes into the documents it delivers.

    Every host delivers a document the same way (`compose_document`), and these fields
    are the whole of what hosts differ in: where the document's references go, whether
    its stylesheets are embedded, the runtime script a served or exported page starts
    under, and the marks a host puts on the document around its source.
    """

    address: Address
    # Embeds stylesheets in place of linking them: a stylesheet's CSS by its path.
    inline_stylesheet: Callable[[str], str] | None = None
    import_map: dict | None = None
    # The runtime's own inline script (`http_assets.page_delivery`). A document with one runs the
    # layer, so it also carries the layer's adopted sheets (`delivery_sheets`) and the
    # prepaint.
    runtime: str | None = None
    # The host's own head metadata, such as a published page's link card.
    head: str = ""
    # Shows the page's words before its runtime has loaded (`standing_copy`), for a
    # host whose readers load the runtime over a mobile network. The runtime's entry
    # then ends the body rather than the head.
    shows_source: bool = False
    # The page root the document names as canonical: the live root, each stamped
    # version, and each immutable revision all serve it, and the page root stands for
    # them. Relative to the delivery, which has no origin to know.
    page_root: str | None = None
    html_attributes: Mapping[str, str] = field(default_factory=dict)


def compose_document(
    source: str,
    revision: int,
    version: int | None,
    *,
    executable: str,
    resources: Mapping[str, Resource],
    registry: Mapping,
    delivery: Delivery,
) -> str:
    """Deliver one authored document under a host's `delivery`.

    Rewrites inline `<script type="text/plain">` data bodies to `<pre>`
    and re-addresses the document (`rebase_document`).
    Runtime-backed deliveries wrap authored body markup and executable head scripts
    inside `<template id="lf-source">` (`wrap_source_template`), letting the single-tree
    runtime paint declared marks (`declared-marks.ts`) and draw the body on boot.
    Delivery's head arrives right after `<head>`, ahead of any authored head elements:
    the prelude, import map, canonical address, prelude script, runtime script, theme,
    adopted sheets, host metadata, and runtime entry. The root carries host attributes
    and the page's Layout (`data-lf-layout`).
    """
    import_map = delivery.import_map
    source = rebase_document(
        source,
        delivery.address,
        registry=registry,
        inline_stylesheet=delivery.inline_stylesheet,
    )
    document = SourceDocument(source)
    if "head" not in document.authoring.wrapper_tags:
        raise ValueError("document has no explicit <head>")
    entry = delivery.address("/leaf.js")
    copy = ""
    if delivery.shows_source and entry is not None:
        copy = standing_copy(document, registry, entry)
    if delivery.runtime is not None:
        source = wrap_source_template(document, copy)
    theme_css = (
        delivery.inline_stylesheet("/theme.css") if delivery.inline_stylesheet else None
    )
    theme = (
        runtime_element("style", {}, theme_css)
        if theme_css is not None
        else runtime_element(
            "link",
            {
                "rel": "stylesheet",
                "href": delivery.address("/theme.css"),
                "crossorigin": "anonymous",
            },
        )
    )
    # Physical page-side placement keeps the theme's lf-base contract, below package
    # and authored overrides. An adopted sheet would rank after those same defaults.
    if delivery.runtime is not None and annotation_mode(document) == "overlay":
        annotation_theme = rebase_css(
            resources[
                "/runtime/annotations/annotation-overlay/annotation-theme.css"
            ].css,
            "/runtime/annotations/annotation-overlay/annotation-theme.css",
            delivery.address,
        )
        theme = (
            runtime_element(
                "style",
                {"data-lf-annotation-theme": True},
                f"{DOCUMENT_LAYER_ORDER}@layer lf-base {{\n{annotation_theme}\n}}",
            )
            + theme
        )
    head = (
        delivery_prelude(document, revision, version, executable)
        + (
            runtime_element("script", {"type": "importmap"}, json_script(import_map))
            if import_map is not None
            else ""
        )
        + (
            runtime_element(
                "link", {"rel": "canonical", "href": f"{delivery.page_root}/"}
            )
            if delivery.page_root is not None
            else ""
        )
        + (
            runtime_element(
                "script",
                {},
                resources["/runtime/prepaint.js"].data.decode(),
            )
            if delivery.runtime is not None
            else ""
        )
        + (delivery.runtime or "")
        + theme
        + (
            delivery_sheets(resources, delivery.address, document)
            if delivery.runtime is not None
            else ""
        )
        + delivery.head
        + (
            runtime_element("script", {"type": "module", "src": entry})
            if entry is not None and not copy
            else ""
        )
    )
    head_start, head_end = document.authoring.wrapper_tags["head"]
    insertions = [(head_end, head)]
    root = dict(delivery.html_attributes)
    if delivery.runtime is not None:
        # The runtime's document root writes `<html>`'s `lang` and `dir` through Effect
        # UI's head (browser/runtime/document-root.js), which takes those it finds
        # listed under its marker (`HtmlHead.marker`) as its own from the start: one an
        # author removes in a revision is then removed, rather than put back as the
        # value delivered here.
        root["data-eui"] = "lang dir"
    if (layout := page_layout(document, registry)) is not None:
        root["data-lf-layout"] = layout
    if root:
        attributes = _attributes(root)
        insertions.append(
            (document.authoring.wrapper_tags["html"][1] - 1, attributes)
            if "html" in document.authoring.wrapper_tags
            # A source may leave <html> implicit; the tag is then written where the
            # parser would have implied it, before the head.
            else (head_start, f"<html{attributes}>")
        )
    for offset, text in sorted(insertions, key=lambda item: item[0], reverse=True):
        source = source[:offset] + text + source[offset:]
    return source
