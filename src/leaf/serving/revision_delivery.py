"""Deliver a revision's documents and resources for the host serving them.

A document and the resources it names use logical page paths: `/page/…` for the
author's files, `/media/…` for the page's images, and the layer's own files at the
root (`/icon.svg`, `/runtime/…`). The resources are the revision's capture with the
delivering Leaf's runtime beside it (`runtime_selection.executing`), which every
caller here is handed. Every host delivers the same bytes under an address of its
own — an HTTP server beneath a revision's URL, a published site beneath
a release, an offline export through document-lifetime object URLs — so each host
passes one
`address` function, from a logical path to the URL it serves that path at, and the
walks below apply it. HTML source spans preserve prose and unrelated attributes,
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
server and the static live shell, and a standalone export. A
host states what it adds as a `Delivery` value, and the composer writes every document
the same way. It also paints what each element's registry entry declares
(`mark_declared`), so the first paint lays out what a script would otherwise only mark
once the registry loads.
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

from leaf.base.schema import BROWSER_DIRS, LAYER_TOP_FILES, MEDIA_DIR, RENDER_CHECKS_DIR
from leaf.source.layer import DOCUMENT_LAYER_ORDER
from leaf.source.passages import element_name, markdown_markup
from leaf.source.registry.contract import (
    authored_inert,
    body_is_data,
    holds_for,
    is_element_name,
)
from leaf.source.registry.kernel import kernel_marks
from leaf.source.resource_urls import authored_imports, dependency_reference
from leaf.source.revision_artifact import Resource, RevisionArtifact, bind_imports
from leaf.source.structure import (
    UTF8_BOM,
    SourceDocument,
    annotation_mode,
    data_body_text,
    delivered_elements,
    element_attrs,
    has_page_layout,
    is_plain_text_script_attrs,
    layout_names,
    page_layout,
    pre_body,
    rel_tokens,
    rewrite_attribute_references,
    script_kind,
    source_index,
    splice,
)
from leaf.source.styles import rewrite_css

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
    the layer generation it belongs to, its page root, the runtime entry, which is
    the seam a harness finds either delivery by, and the registry probe, beside what
    the host `declared` of its own. A served document's runs `bootstrap.js`; an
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


def rebase_css(
    source: str, base: str, address: Address, *, declarations: bool = False
) -> str:
    """Re-address every URL a stylesheet at `base` loads, the rest byte-for-byte.

    Cheap for a sheet read before at any address: `rewrite_css` keeps each sheet's
    parse by its text.
    """
    return rewrite_css(
        source,
        lambda reference: _rebase(reference, base, address),
        declarations=declarations,
    )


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
    inline_stylesheet: Callable[[str], str] | None = None,
) -> str:
    """Re-address every reference an HTML document makes, and nothing else in it.

    An unavailable address removes the attribute; unavailable executable delivery
    removes script elements. CSS omits only declarations that load unavailable assets.
    The references are an authored script's `src` and its literal imports, a
    stylesheet link, every URL `attribute_references` reads, and the URLs of each
    `style` element and attribute — in the document and in each declarative shadow
    root it serializes. Authored prose is also the anchorable record, so a
    route-looking phrase in text stays byte-for-byte what the revision holds.

    `inline_stylesheet`, for a host that embeds its stylesheets, takes a linked
    stylesheet's logical path and returns its CSS, which replaces the link as a
    `style` element keeping the link's media, title, and runtime mark.
    """
    tree = turbohtml.parse(source, scripting=True, source_locations=True)
    index = source_index(source)
    edits = []

    def span(location) -> tuple[int, int]:
        return (
            index(location.start_line, location.start_col),
            index(location.end_line, location.end_col),
        )

    def rebase(reference: str) -> str | None:
        return _rebase(reference, "/index.html", address)

    for element in delivered_elements(tree):
        location = element.source_location
        if location is None:
            continue
        attrs = element_attrs(element)
        tag = element.tag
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
        for name, value in attrs.items():
            if name == "style":
                delivered = rebase_css(value, "/index.html", address, declarations=True)
            elif (tag == "script" and name == "src") or (stylesheet and name == "href"):
                delivered = rebase(value)
            else:
                delivered = rewrite_attribute_references(
                    tag, attrs, name, value, rebase
                )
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
        # Delivery's own scripts (`runtime_element`) run where they stand.
        authored = "data-lf-runtime" not in attrs
        if authored and tag == "script" and script_kind(attrs) in {"module", "classic"}:
            edits.extend(_deferred(source, span, location, attrs))
        if tag in {"script", "style"} and location.end_tag is not None:
            start = index(location.start_tag.end_line, location.start_tag.end_col)
            end = index(location.end_tag.start_line, location.end_tag.start_col)
            body = source[start:end]
            if tag == "style":
                delivered = rebase_css(body, "/index.html", address)
            elif script_kind(attrs) in {"module", "classic"} and not attrs.get("src"):
                delivered = rebase_module(
                    body.encode("utf-8"), "/index.html", address
                ).decode("utf-8")
                if authored and script_kind(attrs) == "classic":
                    # An inline classic script runs from a deferred `data:` file,
                    # which keeps its global scope and sloppy mode. Its lines are
                    # padded to where it stands, and `sourceURL` names the
                    # document, so an error it throws names its line in index.html.
                    line = location.start_tag.end_line
                    text = "\n" * (line - 1) + delivered
                    text += "\n//# sourceURL=index.html"
                    url = "data:text/javascript;charset=utf-8," + quote(text, safe="")
                    _, tag_end = span(location.start_tag)
                    edits.append((tag_end - 1, tag_end - 1, f' src="{url}"'))
                    delivered = ""
            else:
                continue
            if delivered != body:
                edits.append((start, end, delivered))

    return splice(source, edits)


def _deferred(source: str, span, location, attrs: dict) -> list[tuple[int, int, str]]:
    """Edits that hold a page's script until the runtime has read the page.

    The runtime's module runs once the document has parsed, and so does every deferred
    script after it, in document order. A classic script the parser would run where it
    stands, or one marked `async`, could run first, changing what the runtime reads
    as authored and throwing before anything listens. So delivery defers it: `async`
    goes, and a classic script gains `defer`, an inline one by moving its text to a
    `data:` file (`rebase_document`). What it gives up is running mid-parse, which
    leaves `document.write` ignored."""
    edits = []
    if "async" in attrs:
        edits.append((*span(location.attrs["async"]), ""))
    if script_kind(attrs) == "classic" and "defer" not in attrs:
        _, end = span(location.start_tag)
        at = end - (2 if source[end - 2 : end] == "/>" else 1)
        edits.append((at, at, " defer"))
    return edits


def _plain_text_body_edit(
    element, declaration: Mapping, index
) -> tuple[int, int, str] | None:
    """Rewrite a `content: data` / `content: markdown` widget's inline
    `<script type="text/plain">` child into `<pre>` holding the same text, escaped,
    so first paint, package stylesheets, print, failure fallbacks, and every browser
    reader see one canonical `<pre>`. HTML parsing drops the newline right after `<pre>`,
    preserving any intentional leading blank lines in `data_body_text`."""
    if not body_is_data(declaration):
        return None
    for child in element.children:
        if (
            isinstance(child, turbohtml.Element)
            and child.tag == "script"
            and is_plain_text_script_attrs(element_attrs(child))
            and (child_loc := child.source_location) is not None
            and child_loc.end_tag is not None
        ):
            start = index(child_loc.start_tag.start_line, child_loc.start_tag.start_col)
            end = index(child_loc.end_tag.end_line, child_loc.end_tag.end_col)
            return (
                start,
                end,
                f"<pre>\n{html.escape(data_body_text(child), quote=False)}</pre>",
            )
    return None


def rewrite_plain_text_bodies(source: str, registry: Mapping) -> str:
    """Rewrite inline `<script type="text/plain">` bodies inside `body_is_data` widgets
    into canonical `<pre>` elements for runtime-backed deliveries (which skip
    `mark_declared`)."""
    tree = turbohtml.parse(source, scripting=True, source_locations=True)
    index = source_index(source)
    edits: list[tuple[int, int, str]] = []
    for element in tree.find_all(True):
        if (
            element.source_location is None
            or element.closest("template") is not None
            or not is_element_name(element.tag)
        ):
            continue
        declaration = registry.get(element.tag, {})
        if (edit := _plain_text_body_edit(element, declaration, index)) is not None:
            edits.append(edit)
    return splice(source, edits) if edits else source


def mark_declared(
    source: str,
    registry: Mapping,
) -> str:
    """Paint each element's declared marks (`registry.kernel.kernel_marks`), with the
    ARIA role and name a mark's `role` gives, onto its start tag.

    A mark painted by the runtime would land a registry fetch after the document first
    draws, so a workspace would draw its panes before knowing they are panes. What a
    template holds is inert until a module clones it, and a declarative shadow tree's
    content is its host's to style, so neither is marked.

    A mark is declared by the element's tag, so a selector idiom declares none. A
    `section`, `article` or `details` is a flow unless a Layout class or a width of its
    own makes it a block, and is painted `data-lf-flow` as a widget declaring `flow` is.
    The stylesheet then selects every flow by that one attribute (`browser/layouts.css`).
    An element whose body is Markdown words (`content: markdown`) is painted with their
    rendering, so the page first paints the words, at the size, its module will show.
    A data or Markdown body written as an inline `<script type="text/plain">` is
    delivered as a `<pre>` holding the same text, escaped, so the browser, its
    stylesheets and every reader see one form. A flow holding a block that breaks out of
    it is painted with its reach (`data-lf-reach`, `_reach`), by which the stylesheet
    grows its box round the block, and a box holding panes with which of its children
    are panes (`data-lf-panes`, `_panes`), by which a workspace frames and sizes them.
    """
    tree = turbohtml.parse(source, scripting=True, source_locations=True)
    index = source_index(source)
    located = [
        (element, location)
        for element in tree.find_all(True)
        if (location := element.source_location) is not None
        and element.closest("template") is None
    ]
    declarations = {
        element: registry.get(element.tag, {}) if is_element_name(element.tag) else {}
        for element, _ in located
    }
    marks = {
        element: _declared_marks(element, declaration, registry)
        for element, declaration in declarations.items()
    }
    # A flow's reach reads the reach of the flows standing in it, so they come first.
    for element, _ in reversed(located):
        if reach := _reach(element, marks):
            marks[element]["data-lf-reach"] = reach
        if panes := _panes(element, marks):
            marks[element]["data-lf-panes"] = panes
    _mark_layout_boxes(tree, marks)
    edits: list[tuple[int, int, str]] = []
    for element, location in located:
        if marks[element]:
            at = attribute_insertion(element, index)
            edits.append((at, at, _attributes(marks[element])))
        declaration = declarations[element]
        # Declared Markdown words first paint as the rendering their module will draw.
        if (
            declaration.get("content") == "markdown"
            and (text := pre_body(element)) is not None
        ):
            at = index(location.start_tag.end_line, location.start_tag.end_col)
            edits.append(
                (
                    at,
                    at,
                    (
                        '<div class="lf-markdown-body" data-lf-prepaint data-lf-gen="1"'
                        f' data-lf-source-words="{html.escape(text, quote=True)}">'
                        f"{markdown_markup(text)}</div>"
                    ),
                )
            )
        if (edit := _plain_text_body_edit(element, declaration, index)) is not None:
            edits.append(edit)
    return splice(source, edits)


def wrap_source_template(source: str, document: SourceDocument | None = None) -> str:
    """Wrap authored body markup and executable head scripts inside `<template id="lf-source">`.

    The runtime mounts one Effect UI tree from `<template id="lf-source">.content` and
    then runs authored scripts into `<head>` in document order once the first draw commits.
    Data blocks (`application/json`, `importmap`, `speculationrules`), `nomodule` scripts,
    and Leaf's own `data-lf-runtime` scripts stay in `<head>` untouched.
    """
    doc = document or SourceDocument(source)
    tree = doc.tree
    index = source_index(source)
    wrapper_tags = doc.authoring.wrapper_tags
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
        start = index(location.start_tag.start_line, location.start_tag.start_col)
        end = (
            index(location.end_tag.end_line, location.end_tag.end_col)
            if location.end_tag is not None
            else index(location.start_tag.end_line, location.start_tag.end_col)
        )
        moved_scripts.append(source[start:end])
        edits.append((start, end, ""))
    body_el = tree.find("body")
    html_el = tree.find("html")
    open_at = wrapper_tags["body"][1]
    open_prefix = '<template id="lf-source">' + "".join(moved_scripts)
    close_suffix = "</template>"
    if (
        body_el is not None
        and body_el.source_location
        and body_el.source_location.end_tag
    ):
        close_at = index(
            body_el.source_location.end_tag.start_line,
            body_el.source_location.end_tag.start_col,
        )
    elif (
        html_el is not None
        and html_el.source_location
        and html_el.source_location.end_tag
    ):
        close_at = index(
            html_el.source_location.end_tag.start_line,
            html_el.source_location.end_tag.start_col,
        )
    else:
        close_at = len(source)
    if open_at == close_at:
        edits.append((open_at, open_at, open_prefix + close_suffix))
    else:
        edits.append((open_at, open_at, open_prefix))
        edits.append((close_at, close_at, close_suffix))
    return splice(source, edits)


def unwrap_source_template(source: str) -> str:
    """Remove the `<template id="lf-source">...</template>` wrapper added by
    `wrap_source_template` so HTML parsers (such as `SourceDocument`) index the
    authored body directly."""
    tree = SourceDocument(source).tree
    template = tree.find("template", id="lf-source")
    if template is None or template.source_location is None:
        return source
    location = template.source_location
    if location.end_tag is None:
        return source
    index = source_index(source)
    edits = [
        (
            index(location.start_tag.start_line, location.start_tag.start_col),
            index(location.start_tag.end_line, location.start_tag.end_col),
            "",
        ),
        (
            index(location.end_tag.start_line, location.end_tag.start_col),
            index(location.end_tag.end_line, location.end_tag.end_col),
            "",
        ),
    ]
    return splice(source, edits)


def _declared_marks(element, declaration: Mapping, registry: Mapping) -> dict:
    """The attributes painting what the element's registry entry declares, and the
    flow mark of a native `section`, `article` or `details` (`mark_declared`)."""
    attrs = element_attrs(element)
    content = element.tag not in {"html", "body", "main"} and (
        element.closest("body") is not None
    )
    marks = {}
    for key, mark in kernel_marks().items():
        declared = holds_for(attrs, declaration.get(key))
        authored = mark.get("authored")
        inert = authored and authored_inert(key, declaration, attrs, content=content)
        # A flow takes no width of its own, whatever its markup says.
        if inert == "flow":
            continue
        if authored in attrs and not inert:
            value = attrs[authored]
        elif declared:
            value = "" if declared is True or mark.get("presence") else str(declared)
        else:
            continue
        if key == "views":
            # Only the browser evaluates view selectors, including before modules.
            marks["data-lf-view-members"] = declared["members"]
            value = ""
        marks[mark["attribute"]] = value
        if role := mark.get("role", {}).get(value):
            aria_label = element_name(element, registry) or None
            for name, aria in (("role", role), ("aria-label", aria_label)):
                if name not in attrs:
                    marks[name] = aria
    if (
        element.tag in {"section", "article", "details"}
        and "data-lf-space" not in marks
        and not layout_names(element)
    ):
        marks["data-lf-flow"] = ""
    return marks


def _reach(element, marks: Mapping) -> str | None:
    """How far a flow's box grows round the blocks breaking out of it
    (`browser/layouts.css`, "Breakouts"): `available` when one of them takes the room
    on both sides, as a sidebar Layout does, `wide` when one grows only after the
    prose, and None for an element that isn't a flow or holds neither. The blocks are
    its children and those of the flows standing in it, whose reach `marks` already
    holds. A stylesheet's `:has()` could ask this, but Firefox would then restyle the
    flow's whole subtree on every write inside it, as each widget makes while it draws.
    """
    if "data-lf-flow" not in marks[element]:
        return None
    found = set()
    for child in element.children:
        if child not in marks:
            continue
        child_marks = marks[child]
        if "sidebar" in layout_names(child):
            found.add("available")
        elif child_marks.get("data-lf-space") in {"wide", "available"}:
            found.add(child_marks["data-lf-space"])
        elif "data-lf-reach" in child_marks:
            found.add(child_marks["data-lf-reach"])
    return "available" if "available" in found else "wide" if found else None


def _panes(element, marks: Mapping) -> str | None:
    """Which of a box's children are panes (`browser/layouts.css`, "A page's grid of
    panes"): `only` when each of them is one, a script, style or template aside, `some`
    when some are, and None when none is. A stylesheet's `:has()` could ask this of
    every box in a workspace, but Firefox would then restyle boxes near each write
    anywhere in the workspace (`css-has-named-anchor`)."""
    children = [
        child
        for child in element.children
        if child in marks and child.tag not in {"script", "style", "template"}
    ]
    panes = [
        child
        for child in children
        if marks[child].get("data-lf-reading-role") == "pane"
    ]
    if not panes:
        return None
    return "only" if len(panes) == len(children) else "some"


def _mark_layout_boxes(tree, marks: Mapping) -> None:
    """Paint `data-lf-layout-box` on each page Layout box (`main`, a direct child of a
    Layout-less `main`, or a child of a view inside a direct `data-lf-views` holder of
    a Layout-less `main`) and `data-lf-layout-shell` on each Layout-less container
    holding them (`"views"` on `main` for view-level Layouts, `""` on `main` for direct
    Layout children and on each such view). Mirrored in
    `browser/runtime/readings/declared-marks.ts`."""
    main = tree.select_one("body > main")
    if main is None:
        return
    if has_page_layout(main):
        marks[main]["data-lf-layout-box"] = ""
        return
    has_direct_layout = False
    has_views = False
    for child in main.children:
        if child not in marks:
            continue
        if has_page_layout(child):
            marks[child]["data-lf-layout-box"] = ""
            has_direct_layout = True
        if "data-lf-views" in marks[child]:
            view_layouts = [
                box
                for view in child.children
                if view in marks
                for box in view.children
                if box in marks and has_page_layout(box)
            ]
            if view_layouts:
                has_views = True
                for view in child.children:
                    if view in marks:
                        marks[view]["data-lf-layout-shell"] = ""
                for box in view_layouts:
                    marks[box]["data-lf-layout-box"] = ""
    if has_views:
        marks[main]["data-lf-layout-shell"] = "views"
    elif has_direct_layout:
        marks[main]["data-lf-layout-shell"] = ""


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
            for name in (*BROWSER_DIRS, RENDER_CHECKS_DIR)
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
    served through ``widgets/<tag>.js`` must pass its manifest path here
    (``/page/widgets/<tag>.js``), which is the base of its authored imports.
    """
    if resource.mime == "application/javascript" and logical_path.startswith("/page/"):
        return Resource(
            rebase_module(resource.data, logical_path, address),
            resource.mime,
        )
    if resource.mime == "text/css":
        return Resource(
            rebase_css(resource.data.decode("utf-8"), logical_path, address).encode(
                "utf-8"
            ),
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
    layer's mark, which the panel's leaf masks with, a package's replacement included.
    Inline, the leaf is drawn in the first frame the panel mounts without an extra
    round trip; a preload of the mark missed when a script outside the page's own
    world, such as a test driver's or an extension's, styled it first.
    """

    def text(path, address=address):
        return rebase_css(resources[path].data.decode("utf-8"), path, address)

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
    Edge-to-edge layout lets the chrome use the device's safe-area insets.
    """
    viewport = (
        ""
        if any(
            meta["name"].lower() == "viewport"
            for meta in document.authoring.named_metas
        )
        else '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">'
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

    Offline non-runtime fallbacks (`delivery.runtime is None`) are painted with what
    `registry` declares (`mark_declared`) so authored body HTML stays readable without
    JavaScript. Runtime-backed deliveries re-address the document (`rebase_document`),
    wrap authored body markup and executable head scripts inside `<template id="lf-source">`
    (`wrap_source_template`), and let the single-tree runtime paint declared marks and
    draw the body on boot. Delivery's head arrives right after `<head>`, ahead of any
    authored head elements: the prelude, import map, canonical address, prelude script,
    runtime script, theme, adopted sheets, host metadata, and runtime entry. The root
    carries host attributes and the page's Layout (`data-lf-layout`).
    """
    import_map = delivery.import_map
    if delivery.runtime is None:
        source = mark_declared(source, registry)
    else:
        source = rewrite_plain_text_bodies(source, registry)
    source = rebase_document(
        source,
        delivery.address,
        inline_stylesheet=delivery.inline_stylesheet,
    )
    document = SourceDocument(source)
    if "head" not in document.authoring.wrapper_tags:
        raise ValueError("document has no explicit <head>")
    if delivery.runtime is not None:
        source = wrap_source_template(source, document)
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
            ].data.decode("utf-8"),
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
                resources["/runtime/base/document-inputs.js"].data.decode()
                + "\n"
                + resources["/runtime/prepaint.js"].data.decode(),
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
            if (entry := delivery.address("/leaf.js")) is not None
            else ""
        )
    )
    head_start, head_end = document.authoring.wrapper_tags["head"]
    insertions = [(head_end, head)]
    root = dict(delivery.html_attributes)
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
    return UTF8_BOM + source
