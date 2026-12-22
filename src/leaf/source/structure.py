"""One parsed source document and its structural readings, among them the widgets an
element stands in (`enclosing_widgets`) and whether one is an exhibit (`shown_in`,
`quoted_in`)."""

import hashlib
import re
from collections.abc import Mapping
from functools import cached_property, lru_cache
from html import escape

import turbohtml

from leaf.base.findings import Finding
from leaf.base.schema import MEDIA_DIR
from leaf.source.registry.contract import exhibits, leaf_idioms
from leaf.source.registry.kernel import kernel_authored
from leaf.source.resource_urls import ReferenceError, resource_reference

# ---------- check: deterministic pre-handover lint ----------

VOID_TAGS = {
    "area",
    "base",
    "br",
    "col",
    "embed",
    "hr",
    "img",
    "input",
    "link",
    "meta",
    "param",
    "source",
    "track",
    "wbr",
}
# Elements whose end tag HTML lets you omit — leaving one "unclosed" is valid,
# so the balance check must not flag them (only genuinely-open structural
# elements like <div>/<section> point at a real layout bug).
OPTIONAL_END = {
    "p",
    "li",
    "dd",
    "dt",
    "td",
    "th",
    "tr",
    "thead",
    "tbody",
    "tfoot",
    "option",
    "optgroup",
    "caption",
    "colgroup",
    "rp",
    "rt",
    "html",
    "head",
    "body",
}
# HTML's ASCII whitespace: an id may hold none of it.
ASCII_WHITESPACE = frozenset("\t\n\f\r ")
# The attributes HTML lets any element carry (the HTML standard's "Global attributes"):
# its own list, DOM's `class`, `id` and `slot`, ARIA's `role` and `aria-*`, custom data
# attributes, and the event handler content attributes, each `on` and an event's name.
# One pattern, which the static check compiles (`markup_checks/instances.py`) and the
# render check compiles in the browser (`undeclaredAttrs`), each with its own exceptions.
GLOBAL_ATTRIBUTES = "|".join(
    (
        "accesskey",
        "autocapitalize",
        "autocorrect",
        "autofocus",
        "class",
        "contenteditable",
        "customelementregistry",
        "dir",
        "draggable",
        "enterkeyhint",
        "headingoffset",
        "headingreset",
        "hidden",
        "id",
        "inert",
        "inputmode",
        "is",
        "itemid",
        "itemprop",
        "itemref",
        "itemscope",
        "itemtype",
        "lang",
        "nonce",
        "popover",
        "role",
        "slot",
        "spellcheck",
        "style",
        "tabindex",
        "title",
        "translate",
        "writingsuggestions",
        "aria-[a-z]+",
        "data-.+",
        "on[a-z]+",
    )
)

# Blocks a user predictably points at whole rather than quoting: a run of code,
# a table, a figure, an aside set off from the prose, and a picture, which holds no
# words to quote — and the sections references/page-authoring.md holds to "Stable
# anchors". Widgets aren't listed because the registry's schemas already demand ids
# wherever pointing at one matters.
SECTION_TAGS = {"section", "article"}
HEADINGS = frozenset({"h1", "h2", "h3", "h4", "h5", "h6"})
WHOLE_BLOCK_TAGS = {"aside", "pre", "table", "figure", "img", "svg", "video", "canvas"}
# Where an aim that found no tighter id has escaped to: naming one of these is
# naming most of the page.
SECTIONING_TAGS = {"section", "article", "main", "body"}
# The page-wide allocations the runtime reads from `body`, which a sample template
# carries onto its child's body (`$authored` in the kernel registry).
PAGE_ALLOCATIONS = kernel_authored()["allocations"]


def authored_classes(registry: Mapping) -> frozenset[str]:
    """The `lf-` classes an author writes: those the selector idioms of `registry`, the
    core layer's, name, such as `lf-scroll` on a box the page scrolls."""
    return frozenset(
        name for key in registry for name in re.findall(r"\.(lf-[\w-]+)", key)
    )


AUTHORED_CLASSES = authored_classes(leaf_idioms())
# The allocations a page occurrence may state, each attribute with the values it takes:
# a block's width in the page's flow, whether it bounds its own height, and the
# page-wide ones. Delivery honours a width or bound only where it means something
# (`authored` in the kernel registry's `$marks`), and paints it for the runtime to
# read.
AUTHORED_ALLOCATIONS = {
    "data-width": ("wide", "available"),
    "data-bound": ("start", "end"),
    **{attr: tuple(values) for attr, values in PAGE_ALLOCATIONS.items()},
}


# The script types a browser runs as JavaScript, per the HTML standard: no type, or a
# JavaScript MIME type, runs as a classic script, and "module" as a module. It reads
# "importmap" and "speculationrules" as JSON, and never runs any other type.
JAVASCRIPT_TYPES = frozenset(
    {
        "",
        "application/ecmascript",
        "application/javascript",
        "application/x-ecmascript",
        "application/x-javascript",
        "text/ecmascript",
        "text/javascript",
        "text/javascript1.0",
        "text/javascript1.1",
        "text/javascript1.2",
        "text/javascript1.3",
        "text/javascript1.4",
        "text/javascript1.5",
        "text/jscript",
        "text/livescript",
        "text/x-ecmascript",
        "text/x-javascript",
    }
)


def script_kind(attrs: dict) -> str:
    """What a browser does with a script element: "module", "classic", "importmap",
    "speculationrules", or "data" for a block it never runs."""
    kind = (attrs.get("type") or "").strip().lower()
    if kind in {"module", "importmap", "speculationrules"}:
        return kind
    return "classic" if kind in JAVASCRIPT_TYPES else "data"


def is_plain_text_script_attrs(attrs: Mapping) -> bool:
    """Whether a `<script>`'s attributes declare an inline `text/plain` data body."""
    return (
        "src" not in attrs and (attrs.get("type") or "").strip().lower() == "text/plain"
    )


def is_data_body_element(node) -> bool:
    """Whether `node` is a `<pre>` or inline `<script type="text/plain">` widget body."""
    if not isinstance(node, turbohtml.Element):
        return False
    if node.tag == "pre":
        return True
    return node.tag == "script" and is_plain_text_script_attrs(element_attrs(node))


def data_body_text(node) -> str:
    """The text of a `<pre>` or `<script type="text/plain">` body.

    HTML5 drops one leading newline immediately following `<pre>` during parsing, while
    `<script>` keeps every character verbatim; dropping one leading newline on `<script>`
    makes multi-line `<script type="text/plain">\\n…` read identically to `<pre>\\n…`."""
    text = _text_content(node)
    return text.removeprefix("\n") if node.tag == "script" else text


def _srcset_urls(value: str):
    """Yield URL spans from the browser's comma-and-descriptor image candidate form."""
    cursor = 0
    while cursor < len(value):
        while cursor < len(value) and (value[cursor].isspace() or value[cursor] == ","):
            cursor += 1
        start = cursor
        while cursor < len(value) and not value[cursor].isspace():
            cursor += 1
        end = cursor
        while end > start and value[end - 1] == ",":
            end -= 1
        if end > start:
            yield start, end, value[start:end]
        if end != cursor:
            continue
        depth = 0
        while cursor < len(value):
            char = value[cursor]
            if char == "(":
                depth += 1
            elif char == ")" and depth:
                depth -= 1
            elif char == "," and not depth:
                cursor += 1
                break
            cursor += 1


def source_index(source: str):
    """Map the parser's (line, column) positions back to offsets in `source`.

    The parser's own offsets count a CRLF as one character, so an edit placed by them
    lands short of its span in a CRLF source; its lines and columns do not.
    """
    lines = [0, *(match.end() for match in re.finditer(r"\r\n?|\n", source))]
    return lambda line, column: lines[line - 1] + column


def _start(element) -> tuple[int, int]:
    """Where a source element's start tag begins: its identity across walks."""
    start = element.source_location.start_tag
    return (start.start_line, start.start_col)


def element_attrs(element) -> dict:
    """An element's attributes as its source spells them, a token list joined."""
    return {
        name: " ".join(value) if isinstance(value, list) else value
        for name, value in element.attrs.items()
    }


def delivered_tree(source: str) -> turbohtml.Document:
    """`source` as delivery's rewrite walks it (`revision_delivery.rebase_document`),
    and as every reader of the CSS that rewrite delivers reads it (`delivered_sheets`),
    so they meet the same sheets. Each declared shadow root stays a template, whose
    contents the walk meets as any template's, whatever its mode: a parse that attached
    a closed root would drop what it holds, and delivery opens it."""
    return turbohtml.parse(
        source,
        scripting=True,
        source_locations=True,
        allow_declarative_shadow_roots=False,
    )


def delivered_sheets(document: "SourceDocument"):
    """Each stylesheet delivery rewrites in `document` (`delivered_tree`), as its
    CSS, the name its author finds it by, and whether it is a style attribute's
    declarations: each `<style>` element's text and each `style` attribute."""
    index = source_index(document.html)
    for element in document.delivered.find_all(True):
        location = element.source_location
        if location is None:
            continue
        line = location.start_tag.start_line
        style = element.attrs.get("style")
        if isinstance(style, str):
            yield style, f"<{element.tag} style> (line {line})", True
        if element.tag == "style" and location.end_tag is not None:
            start = index(location.start_tag.end_line, location.start_tag.end_col)
            end = index(location.end_tag.start_line, location.end_tag.start_col)
            yield document.html[start:end], f"page <style> (line {line})", False


@lru_cache(maxsize=4096)
def _local_resource(value: str) -> tuple[str, str] | None:
    """Read an attribute candidate; arbitrary prose need not be a valid URL.

    A pure reading of the value, asked of every attribute a document carries, so it
    is kept by value: a layer's examples and a page's revisions repeat the same
    attributes, each of which costs two WHATWG parses."""
    try:
        return resource_reference(value, "/index.html")
    except ReferenceError:
        return None


# Each attribute by which HTML or SVG opens a document at a URL: a link, a form, or a
# page set inside this one.
_OPENS = frozenset(
    {
        ("a", "href"),
        ("a", "xlink:href"),
        ("area", "href"),
        ("button", "formaction"),
        ("form", "action"),
        ("iframe", "src"),
        ("input", "formaction"),
        ("object", "data"),
    }
)


def attribute_references(tag: str, name: str, value: str):
    """Yield the `(start, end)` span of each URL one attribute value carries.

    A resource attribute carries the URL of a resource its element names: an image's
    `src` or `srcset`, a poster, an SVG image, filter image, or use `href`, and a
    `<link>`'s `href` whatever relation it declares, such as a stylesheet, an icon, a
    preload or a prefetch.
    An attribute that opens a document (`_OPENS`) carries a reference where it names a
    file of the page's, under `/page/` or `/media/`. It may as well name another site,
    an email address or a place in this page, so any other value stands as written.
    Any other attribute whose whole value is a page media path names that media — a
    widget's before and after shot. Capture keeps what these name and delivery
    re-addresses exactly these, so a revision's record and its delivered document agree
    about which references it has.
    """
    normalized_tag = tag.lower()
    if name == "srcset":
        if normalized_tag in {"img", "source"}:
            yield from ((start, end) for start, end, _ in _srcset_urls(value))
        return
    if (
        (name in {"src", "poster"} and normalized_tag not in {"script", "iframe"})
        or (name == "href" and normalized_tag == "link")
        or (
            name in {"href", "xlink:href"}
            and normalized_tag in {"feimage", "image", "use"}
        )
        or (
            # A path under either directory takes a separator, written or escaped,
            # that an id or a word lacks, so only a value holding one is parsed as a URL.
            any(separator in value for separator in "/\\%")
            and (reference := _local_resource(value)) is not None
            and (
                reference[0].startswith(f"/{MEDIA_DIR}/")
                or (
                    (normalized_tag, name) in _OPENS
                    and reference[0].startswith("/page/")
                )
            )
        )
    ):
        yield 0, len(value)


def rewrite_attribute_references(
    tag: str, name: str, value: str, rewrite
) -> str | None:
    """Rewrite just the URL spans `attribute_references` reads in one value."""
    edits = []
    for start, end in attribute_references(tag, name, value):
        replacement = rewrite(value[start:end])
        if replacement is None:
            return None
        edits.append((start, end, replacement))
    return splice(value, edits)


def splice(source, edits):
    """`source`, a str or bytes, with each `(start, end, text)` edit's range replaced
    by its text.

    The ranges must not overlap. Edits at one offset land in the order their texts
    sort. Joining the pieces once keeps the splice linear in the source's size, where
    splicing each of a large page's thousands of marks into a fresh copy is not."""
    pieces = []
    at = 0
    for start, end, text in sorted(edits):
        pieces += (source[at:start], text)
        at = end
    pieces.append(source[at:])
    return source[:0].join(pieces)


def pre_body(element) -> str | None:
    """The text of `element`'s first `<pre>` or inline `<script type="text/plain">`
    child: for `<pre>`, its `textContent` so a `<code>` naming its language is read
    through; for `<script type="text/plain">`, its raw text with one optional leading
    newline dropped to match HTML's `<pre>` rule. Delivery rewrites `<script>` bodies to
    `<pre>` (`revision_delivery.rebase_document`) so the browser reads one `<pre>` form.
    The body a Markdown-bodied element renders, a written Markdown file first paints and
    a `body` state record reads, or None where it has none."""
    body = next(
        (child for child in element.children if is_data_body_element(child)),
        None,
    )
    return None if body is None else data_body_text(body)


def _text_content(node) -> str:
    """`node`'s text as the DOM's `textContent` reads it: every text node under it,
    comments left out, and a `<template>`'s contents too, since the browser holds them
    in a fragment of their own rather than among the template's children, where the
    parser here keeps them."""
    return "".join(
        child.data if isinstance(child, turbohtml.Text) else _text_content(child)
        for child in node.children
        if isinstance(child, turbohtml.Text)
        or (isinstance(child, turbohtml.Element) and child.tag != "template")
    )


class SourceDocument:
    """One browser-compatible structural reading of authored HTML.

    TurboHTML owns HTML recovery and source locations. This class retains Leaf's
    authoring-specific indexes and its stricter errors for ambiguous source constructs:
    element ids and their enclosing widget, external assets and metadata, each lf-*
    element's attributes and direct contents, styles, and the
    exact authored construction. It does not maintain a second element stack or
    tree-building grammar, and it keeps foreign SVG as exact source rather than
    reconstructing it.

    Construction reads only the element index: ids and their holders, the lf-*
    records and the live samples. A revision inventory scan of a page's whole
    history reads nothing else of each revision, and the rest costs twenty times the
    tree's parse. Everything else is one more reading, `authoring`, taken on first
    use.

    Registry examples are fragments, so `fragment=True` parses in template context:
    table rows, cells and select options survive without a surrounding document.
    """

    def __init__(self, source: str, *, fragment: bool = False):
        self.html = source
        self.data = source.encode("utf-8")
        self.digest = f"sha256:{hashlib.sha256(self.data).hexdigest()}"
        self.all_ids = []
        # {tag, line, attrs, parent, direct, children, text, body, holder}
        self.lf_elements = []
        self.samples = []
        # id → the record of the innermost lf-* element standing around it, an
        # element's own id standing in itself. Where an id lives is structure; which of
        # those elements is a slot a decision retires and which widget holds it is the
        # registry's word, read by whoever has one, so this parse need not know a widget
        # by name. Containment as enclosing ids, which liveness reads, is
        # `passages.enclosing_ids`.
        self.holders = {}
        self._source = source
        self._fragment = fragment
        # The record of each lf-* element, by where its start tag begins, for the
        # authoring walk: the parser hands out a new object per visit of an element.
        self._records = {}
        self._controls = []
        self._forms = {}
        tree = (
            turbohtml.parse_fragment(
                source, context="template", scripting=True, source_locations=True
            ).parent
            if fragment
            else turbohtml.parse(source, scripting=True, source_locations=True)
        )
        assert isinstance(tree, turbohtml.Document)
        self.tree: turbohtml.Document = tree
        for child in self.tree.children:
            if isinstance(child, turbohtml.Element):
                self._index(child, holder=None, in_svg=False)
        if self.lf_elements:
            for control in self._controls:
                self._sends(control)

    @property
    def title(self) -> str:
        """What the page is called: the text of its first `<title>`, as a browser's
        `document.title` reads it, which passes by a drawing's and a template's."""
        for title in self.tree.find_all("title"):
            if title.namespace is turbohtml.Namespace.HTML and not title.closest(
                "template"
            ):
                words = re.split(f"[{''.join(ASCII_WHITESPACE)}]", title.text)
                return " ".join(filter(None, words))
        return ""

    @cached_property
    def authoring(self) -> "Authoring":
        """What a check, delivery or capture reads beyond the element index."""
        return Authoring(self)

    @cached_property
    def delivered(self) -> turbohtml.Document:
        """This document as delivery walks it (`delivered_tree`). A fragment's own
        parse already keeps each declared shadow root a template."""
        return self.tree if self._fragment else delivered_tree(self.html)

    @cached_property
    def _source_index(self):
        return source_index(self._source)

    @staticmethod
    def _position(element) -> tuple[int, int]:
        current = element
        while current is not None:
            if current.position is not None:
                return current.position
            current = current.parent
        return (1, 0)

    def offsets(self, span) -> tuple[int, int]:
        """Where one of the parser's source spans starts and ends in this source, so
        a caller can splice the source at an element's own tags."""
        return (
            self._source_index(span.start_line, span.start_col),
            self._source_index(span.end_line, span.end_col),
        )

    def _span_source(self, span) -> str:
        start, end = self.offsets(span)
        return self._source[start:end]

    @staticmethod
    def _source_element(element) -> bool:
        return element.source_location is not None

    def _index(self, element, *, holder: dict | None, in_svg: bool) -> None:
        """Record ids, their holders, lf-* elements and live samples: all a
        revision inventory scan reads, so the one walk construction takes."""
        tag = element.tag
        located = element.source_location is not None
        record = None
        if located and (tag.startswith("lf-") or element.attrs.get("id")):
            attrs = element_attrs(element)
            identity = attrs.get("id")
            if identity:
                self.all_ids.append(identity)
                self.holders[identity] = holder
            if tag.startswith("lf-"):
                parent = element.parent
                record = {
                    "tag": tag,
                    "line": self._position(element)[0],
                    "attrs": attrs,
                    "parent": parent.tag
                    if isinstance(parent, turbohtml.Element)
                    else None,
                    "children": [],
                    "data_bodies": 0,
                    "non_body_children": [],
                    "text": False,
                    "body": "",
                    "holder": holder,
                    "sends": [],
                }
                self.lf_elements.append(record)
                self._records[_start(element)] = record
                if identity:
                    self.holders[identity] = record

        if located and tag in ("button", "input"):
            self._controls.append(element)
        if located and tag == "form" and (named := element.attrs.get("id")):
            self._forms.setdefault(named, element)

        if in_svg or (located and tag == "svg"):
            for child in element.children:
                if isinstance(child, turbohtml.Element):
                    self._index(child, holder=holder, in_svg=True)
            return

        if record is not None:
            self._record_direct_contents(record, element)
        for child in element.children:
            if isinstance(child, turbohtml.Element):
                self._index(child, holder=record or holder, in_svg=False)

        if tag == "template" and "data-sample" in element.attrs:
            self._sample_resources(element)

    def _sends(self, control) -> None:
        """Note on each lf-* element round both a submit button and its form where the two
        stand (`sends`, which `sends_form` reads against a vocabulary). HTML decides which
        buttons submit, except that an image button doesn't count here, and in which form:
        the one its `form` names, or else the one around it. `method="dialog"` closes a
        dialog and sends nothing. `lf-playground.ts` (`sends`) reads the same fact as it
        draws."""
        kind = (control.attrs.get("type") or "").lower()
        invokes = "command" in control.attrs or "commandfor" in control.attrs
        if (
            kind in ("button", "reset")
            or (control.tag == "input" and kind != "submit")
            or (kind != "submit" and invokes)
        ):
            return
        around = [at for at in control.ancestors if isinstance(at, turbohtml.Element)]
        form = (
            self._forms.get(control.attrs["form"])
            if "form" in control.attrs
            else next((at for at in around if at.tag == "form"), None)
        )
        if form is None:
            return
        method = control.attrs.get("formmethod", form.attrs.get("method")) or ""
        if method.lower() == "dialog":
            return
        within = [at for at in form.ancestors if isinstance(at, turbohtml.Element)]
        holders = tuple(
            next((rec for at in found if (rec := self._record_of(at))), None)
            for found in (within, around)
        )
        if None in holders or any(
            at.tag == "template" and self._source_element(at) for at in within + around
        ):
            return
        for record in self._chain(holders[0]):
            if any(record is other for other in self._chain(holders[1])):
                record["sends"].append(holders)

    def _record_of(self, element) -> dict | None:
        return (
            self._records.get(_start(element))
            if self._source_element(element)
            else None
        )

    @staticmethod
    def _chain(record: dict | None):
        while record is not None:
            yield record
            record = record["holder"]

    @staticmethod
    def _record_direct_contents(record: dict, element) -> None:
        for child in element.children:
            if isinstance(child, turbohtml.Element):
                record["children"].append(child.tag)
                if is_data_body_element(child):
                    record["data_bodies"] += 1
                else:
                    record["non_body_children"].append(child.tag)
            elif isinstance(child, turbohtml.Text) and child.data.strip():
                record["text"] = True
        if (body := pre_body(element)) is not None:
            record["body"] = body

    def _sample_resources(self, template) -> None:
        """Read the complete child document without merging its identity space.

        The template owns the child's body declarations; their values are validated
        once on that synthesized body by the ordinary child document reader.
        """
        attrs = element_attrs(template)
        location = template.source_location
        content_start = self._source_index(
            location.start_tag.end_line, location.start_tag.end_col
        )
        content_end = (
            self._source_index(location.end_tag.start_line, location.end_tag.start_col)
            if location.end_tag
            else len(self._source)
        )
        body = "".join(
            f' {name}="{escape(value)}"'
            for name, value in attrs.items()
            if name in PAGE_ALLOCATIONS
        )
        source = (
            '<!doctype html><html lang="en"><head>'
            '<meta name="viewport" content="width=device-width, initial-scale=1">'
            f"<title>{escape(attrs.get('id', 'Sample'))}</title></head>"
            # The template is the child's content, not its frame. The child is a column
            # page unless the template names its `main`'s classes, as a workspace's
            # `layout-workspace` does, since a document's Layout is not every page's.
            f'<body{body}><main class="{escape(attrs.get("class") or "layout-column")}">'
            # Preserve authored lines, including multiline tags in nested samples.
            + "\n" * (location.start_tag.end_line - 1)
            + self._source[content_start:content_end]
            + "</main></body></html>"
        )
        self.samples.append(
            {
                "attrs": attrs,
                "document": SourceDocument(source),
            }
        )

    @property
    def ids(self) -> set:
        return set(self.all_ids)

    @property
    def by_id(self) -> dict:
        """id → its element record, for every id-bearing lf-* element."""
        return {r["attrs"]["id"]: r for r in self.lf_elements if r["attrs"].get("id")}

    @property
    def restated(self) -> set:
        """Ids this revision declares it has rewritten, which the user's decisions
        resting on them lose (`events.md`, "Widget answers")."""
        return {
            rec["attrs"]["id"]
            for rec in self.lf_elements
            if rec["attrs"].get("id") and "restated" in rec["attrs"]
        }

    @property
    def overruled(self) -> set:
        """Ids this revision declares it keeps its own state on, over a worker's
        report in force — the agent writer's mirror of `restated`."""
        return {
            rec["attrs"]["id"]
            for rec in self.lf_elements
            if rec["attrs"].get("id") and "overruled" in rec["attrs"]
        }

    @property
    def duplicate_ids(self) -> list:
        seen, dupes = set(), set()
        for i in self.all_ids:
            (dupes if i in seen else seen).add(i)
        return sorted(dupes)

    @property
    def reserved_ids(self) -> list:
        """Ids that trespass on the runtime's own namespace (see id_errors)."""
        return sorted({i for i in self.all_ids if i.startswith("lf-")})

    @property
    def spaced_ids(self) -> list:
        """Ids holding ASCII whitespace, which HTML forbids in one (see id_errors)."""
        return sorted({i for i in self.all_ids if not ASCII_WHITESPACE.isdisjoint(i)})


def enclosing_widgets(rec: dict):
    """The lf-* elements standing around one, innermost first."""
    rec = rec["holder"]
    while rec is not None:
        yield rec
        rec = rec["holder"]


def shown_in(rec: dict, registry: dict) -> bool:
    """Inside an element whose tag declares `exhibit`, a widget is shown rather than
    asked, so it puts nothing on the user's list, whether or not the declaration's
    condition holds there. The condition decides only whether it also takes no input
    (`quoted_in`): a widget in an interactive `lf-sample` records its actions in the
    page's log and Undo as a demonstration, and a page's On Me holds only what the page
    itself asks. Same holder-chain walk as `quoted_in`."""
    return any(
        bool(registry.get(node["tag"], {}).get("exhibit"))
        for node in enclosing_widgets(rec)
    )


def sends_form(rec: dict, registry: dict) -> bool:
    """Whether the user can send a form from inside this element by its own submit button.
    A form or button that stands in an exhibit, or in another element of the same kind,
    is that element's."""

    def owns(holder: dict) -> bool:
        while holder is not rec:
            entry = registry.get(holder["tag"], {})
            if holder["tag"] == rec["tag"] or entry.get("exhibit"):
                return False
            holder = holder["holder"]
        return True

    return any(all(map(owns, holders)) for holders in rec["sends"])


def quoted_in(rec: dict, registry: dict) -> bool:
    """Inside an element the registry marks `exhibit` where its condition holds, a
    widget is a mention rather than a use: it takes no input and asks nothing.

    The holder chain answers it, which is the walk `projection.enclosing_slot` makes
    and the one `quotedBy` makes over the DOM for a descriptor's own `quoted` flag.
    Asked of `spoken` instead, containment became a question about the page's words:
    the reading that says what stands around one widget walks every character of the
    document to do it, so an action POST on a 90KB page spent forty milliseconds
    finding out what a single id sat in. It reads a record rather than an id for the
    same reason `quotedBy` takes an element — an element the author left unnamed
    stands where it stands."""
    return any(
        exhibits(node["attrs"], registry.get(node["tag"], {}))
        for node in enclosing_widgets(rec)
    )


NAMING_TAGS = HEADINGS | {"hgroup", "figcaption"}
UNDRAWN_TAGS = {"script", "source", "style", "template"}


def _holds_only(parent, child) -> bool:
    return all(
        node is child
        or (
            node.tag in NAMING_TAGS | UNDRAWN_TAGS
            or (node.tag == "header" and _holds_only(node, None))
            if isinstance(node, turbohtml.Element)
            else not (isinstance(node, turbohtml.Text) and node.data.strip())
        )
        for node in parent.children
    )


class Authoring:
    """A `SourceDocument`'s indexes beyond its element index, read in one walk of
    its tree (`SourceDocument.authoring`): its assets, metadata, styles, references,
    allocations, the content tree, and the source errors a check reports."""

    def __init__(self, document: SourceDocument):
        self._document = document
        # The content node of each of the document's lf-* records, by the record.
        self._nodes_of = {}
        self.errors = []
        # Where the parser repaired the markup: a non-void element written
        # self-closing, and a source element whose required end tag is absent.
        self.self_closing = []
        self.unclosed = []
        # {attrs, parent, position, early_head} per external asset. Applicability and
        # placement belong to the asset record: parallel lists made one fact several
        # representations and let a later parser edit silently misalign them.
        self.external_scripts = []
        # Exact text of each inline script: the capture digests it.
        self.inline_scripts = []
        # Every <link>, whatever relation it declares. Two checks read these — the one
        # stylesheet a page dresses itself with, and the canonical address only
        # delivery may name — and indexing the tag answers both from one parse.
        self.links = []
        # {tag, line} per element that declares something about the whole document:
        # a <base>, an http-equiv <meta>, an import map.
        self.document_declarations = []
        # {name, content, line} per <meta name>, lf- declarations and ordinary
        # document metadata alike: one index of what the head names, so a user
        # after a description does not need a second parse of the same head.
        self.named_metas = []
        # Recovery erases a duplicate body, so count its tags in the source.
        self.body_lines = []
        self.head_lines = []
        self.head_elements = []  # (line, direct child of authored html)
        # /media/ paths any attribute points at, so the check reads references and not
        # mentions: a page documenting Leaf can write one in prose without demanding a
        # screenshot that nothing displays.
        self.media_refs = set()
        self.resource_refs = set()
        self.style_blocks = []  # {css, line, attrs} per independent <style> sheet
        self.inline_styles = []  # {tag, line, style} per style="" declaration list
        # {tag, line, target, command} per element with a commandfor attribute.
        self.invokers = []
        # {tag, id, line, attr, value, in_template, content} per authored allocation
        # (`AUTHORED_ALLOCATIONS`).
        self.authored_allocations = []
        # {tag, line, under, holds} per id-less pointable block, where under is the
        # nearest ancestor carrying an id, which is where a user's aim would otherwise
        # land, and holds says something inside it takes an aim: a whole block that
        # lands there too, or an element with an id of its own.
        self.bare_blocks = []
        self._bare_wholes = {}  # each whole block's record, by where it starts
        # (tag, line, markers) per element wearing a data-lf-* attribute or lf-* class
        # but the kernel's idioms (`AUTHORED_CLASSES`). The prefix reserves names the
        # runtime may coin later, without another list.
        self.reserved_markers = []
        # The same parse retains ordinary HTML, exact text, and construction locations
        # for inspection. Widget validation keeps its specialized index; content is one
        # tree, with no reconstructed HTML or parent objects.
        self.content = []
        self.nodes = []
        # (start, end) of the first html, head, and body start tag the source spells:
        # where delivery writes into the document.
        self.wrapper_tags = {}
        self._first_body_position = None
        self._source_errors()
        for child in document.tree.children:
            if isinstance(child, turbohtml.Element):
                self._visit(child, self.content)
        del self._document, self._first_body_position, self._bare_wholes

    def node_of(self, record: dict) -> dict | None:
        """The content node of one of the document's lf-* records, or None for one
        inside SVG, which keeps its exact source rather than a tree."""
        return self._nodes_of.get(id(record))

    def _source_errors(self) -> None:
        document = self._document
        tokens = list(turbohtml.tokenize(document._source, capture_source=True))
        body_starts = [
            token
            for token in tokens
            if token.type is turbohtml.TokenType.START_TAG and token.tag == "body"
        ]
        self.body_lines = [token.line for token in body_starts]
        self._first_body_position = (
            (body_starts[0].line, body_starts[0].col) if body_starts else None
        )
        head_starts = [
            token
            for token in tokens
            if token.type is turbohtml.TokenType.START_TAG and token.tag == "head"
        ]
        self.head_lines = [token.line for token in head_starts]
        for token in tokens:
            if token.type is turbohtml.TokenType.START_TAG and token.tag in {
                "html",
                "head",
                "body",
            }:
                assert token.source is not None
                start = document._source_index(token.line, token.col)
                self.wrapper_tags.setdefault(
                    token.tag, (start, start + len(token.source))
                )
        starts = {
            (token.line, token.col): token
            for token in tokens
            if token.type is turbohtml.TokenType.START_TAG
        }
        for element in document.tree.descendants:
            if not isinstance(element, turbohtml.Element):
                continue
            location = element.source_location
            if location is None or location.end_tag is not None:
                continue
            start_source = document._span_source(location.start_tag).rstrip()
            if (
                element.tag not in VOID_TAGS | OPTIONAL_END
                and not start_source.endswith("/>")
            ):
                self.unclosed.append((element.tag, element.source_line))

        for error in document.tree.errors:
            if error.code == "non-void-html-element-start-tag-with-trailing-solidus":
                token = starts.get((error.line, error.col))
                tag = token.tag if token is not None else "element"
                self.self_closing.append(
                    Finding("self-closing", f"<{tag}>", {"line": error.line})
                )

    def _record_element(
        self,
        element,
        attrs: dict,
        *,
        parent_tag: str | None,
        ancestors: tuple,
    ) -> None:
        tag = element.tag
        line, column = SourceDocument._position(element)
        before_body = (
            self._first_body_position is None
            or (
                line,
                column,
            )
            < self._first_body_position
        )
        in_head = "head" in ancestors
        if tag == "script":
            script = {
                "attrs": attrs,
                "parent": parent_tag,
                "patch_region": "head" if in_head else "body",
                "position": (line, column),
                "early_head": in_head and before_body,
                "line": line,
            }
            if attrs.get("src"):
                self.external_scripts.append(script)
            else:
                self.inline_scripts.append({**script, "body": element.text})
        if (
            tag == "base"
            or (tag == "meta" and "http-equiv" in attrs)
            or (tag == "script" and script_kind(attrs) == "importmap")
        ):
            self.document_declarations.append({"tag": tag, "line": line})
        if tag == "link":
            self.links.append(
                {
                    "attrs": attrs,
                    "parent": parent_tag,
                    "early_head": in_head and before_body,
                    "line": line,
                }
            )
        if tag == "meta" and attrs.get("name"):
            self.named_metas.append(
                {"name": attrs["name"], "content": attrs.get("content"), "line": line}
            )
        if attrs.get("style"):
            self.inline_styles.append(
                {"tag": tag, "line": line, "style": attrs["style"]}
            )
        if "commandfor" in attrs:
            self.invokers.append(
                {
                    "tag": tag,
                    "line": line,
                    "target": attrs["commandfor"],
                    "command": attrs.get("command") or "",
                }
            )
        for attr in AUTHORED_ALLOCATIONS:
            if attr in attrs and not (
                tag == "template"
                and "data-sample" in attrs
                and attr in PAGE_ALLOCATIONS
            ):
                self.authored_allocations.append(
                    {
                        "tag": tag,
                        "id": attrs.get("id") or "",
                        "line": line,
                        "attr": attr,
                        "value": attrs[attr],
                        "attrs": attrs,
                        # Where delivery reads it: it skips a template and what it
                        # holds, which is inert until cloned, and only a block in the
                        # page's flow takes room (`registry.contract.authored_inert`).
                        "in_template": "template" in (tag, *ancestors),
                        "content": tag not in {"html", "body", "main"}
                        and "body" in ancestors,
                    }
                )
        markers = sorted(name for name in attrs if name.startswith("data-lf-"))
        markers += sorted(
            name
            for name in (attrs.get("class") or "").split()
            if name.startswith("lf-") and name not in AUTHORED_CLASSES
        )
        if markers:
            self.reserved_markers.append((tag, line, markers))
        references = [
            (name, value[start:end])
            for name, value in attrs.items()
            if isinstance(value, str)
            for start, end in attribute_references(tag, name, value)
        ]
        self.resource_refs.update(reference for _, reference in references if reference)
        for _, reference in references:
            resolved = _local_resource(reference)
            if resolved is None:
                continue
            path, _suffix = resolved
            if path.startswith(f"/{MEDIA_DIR}/"):
                self.media_refs.add(path)

    def _note_aim(self, element, attrs: dict, line: int) -> None:
        """Record a pointable block with no id of its own (`bare_blocks`). On the way
        to the id its aim lands on, each whole block around it learns that it holds
        another, as it does from an element inside it that has an id. A whole block
        whose own attributes mark it as decoration, `aria-hidden` as an icon carries
        or an image's empty `alt`, is nothing a reader points at. A block alone with its
        heading or caption in the element with that id (`_holds_only`) needs none of its
        own, except a section that opens with a heading, whose link then needs one."""
        whole = element.tag in WHOLE_BLOCK_TAGS
        named = bool(attrs.get("id"))
        if not (named or whole or element.tag in SECTION_TAGS):
            return
        decoration = attrs.get("aria-hidden") == "true" or attrs.get("alt") == ""
        if whole and not named and decoration:
            return
        opens = next(
            (node for node in element.children if isinstance(node, turbohtml.Element)),
            None,
        )
        unlinked = (
            element.tag in SECTION_TAGS
            and opens is not None
            and opens.tag in HEADINGS | {"hgroup"}
            and not element_attrs(opens).get("id")
        )
        under, lone, inside = None, not unlinked, element
        for ancestor in element.ancestors:
            if not isinstance(ancestor, turbohtml.Element):
                continue
            lone, inside = lone and _holds_only(ancestor, inside), ancestor
            ancestor_id = element_attrs(ancestor).get("id")
            if ancestor_id:
                under = (ancestor.tag, ancestor_id)
                break
            if (whole or named) and ancestor.tag in WHOLE_BLOCK_TAGS:
                holder = self._bare_wholes.get(_start(ancestor))
                if holder:
                    holder["holds"] = True
        if named or (under and lone):
            return
        block = {"tag": element.tag, "line": line, "under": under, "holds": False}
        self.bare_blocks.append(block)
        if whole:
            self._bare_wholes[_start(element)] = block

    def _visit(
        self,
        element,
        output: list,
        *,
        ancestors: tuple = (),
        in_svg: bool = False,
    ) -> None:
        document = self._document
        source_element = document._source_element(element)
        skip_implied = not source_element
        parent = element.parent
        parent_tag = parent.tag if isinstance(parent, turbohtml.Element) else None
        record = document._records.get(_start(element)) if source_element else None
        # A record and its node share one attribute dict, as they share one element.
        attrs = record["attrs"] if record is not None else element_attrs(element)
        line, column = document._position(element)

        if source_element:
            self._record_element(
                element, attrs, parent_tag=parent_tag, ancestors=ancestors
            )

        if source_element and not in_svg and element.tag == "head":
            direct = isinstance(parent, turbohtml.Element) and parent.tag == "html"
            self.head_elements.append(
                (line, direct and document._source_element(parent))
            )

        next_ancestors = (*ancestors, element.tag)
        if in_svg:
            for child in element.children:
                if isinstance(child, turbohtml.Element):
                    self._visit(child, output, ancestors=next_ancestors, in_svg=True)
            return

        if source_element and element.tag == "svg":
            location = element.source_location
            end = location.end_tag or location.start_tag
            markup = document._source[
                document._source_index(
                    location.start_tag.start_line, location.start_tag.start_col
                ) : document._source_index(end.end_line, end.end_col)
            ]
            node = {
                "tag": element.tag,
                "attrs": attrs,
                "line": line,
                "column": column + 1,
                "content": [],
                "markup": markup,
            }
            output.append(node)
            self.nodes.append(node)
            self._note_aim(element, attrs, line)
            for child in element.children:
                if isinstance(child, turbohtml.Element):
                    self._visit(child, output, ancestors=next_ancestors, in_svg=True)
            return

        child_output = output
        if not skip_implied:
            node = {
                "tag": element.tag,
                "attrs": attrs,
                "line": line,
                "column": column + 1,
                "content": [],
            }
            output.append(node)
            self.nodes.append(node)
            child_output = node["content"]
            if record is not None:
                self._nodes_of[id(record)] = node

            self._note_aim(element, attrs, line)

        for child in element.children:
            if isinstance(child, turbohtml.Element):
                self._visit(child, child_output, ancestors=next_ancestors)
            elif isinstance(child, turbohtml.Text):
                child_output.append(child.data)

        if element.tag == "template" and "data-sample" in attrs and not attrs.get("id"):
            self.errors.append(Finding("unnamed-sample", "<template>", {"line": line}))

        if element.tag == "style":
            self.style_blocks.append(
                {"css": element.text, "line": line, "attrs": attrs}
            )


def rel_tokens(attrs: dict) -> frozenset[str]:
    """The case-insensitive token set carried by one parsed ``rel`` attribute."""
    value = attrs.get("rel") or []
    tokens = value.split() if isinstance(value, str) else value
    return frozenset(token.lower() for token in tokens)


def links_with_rel(links: list[dict], rel: str) -> list[dict]:
    """The indexed links declaring one relation. `rel` carries a space-separated
    token list, so a relation is a token in it rather than a substring of it."""
    return [link for link in links if rel.lower() in rel_tokens(link["attrs"])]


def annotation_mode(document: SourceDocument) -> str:
    """The document's selected annotation presentation; omission keeps the overlay.

    This is immutable boot configuration, distinct from the tab's current annotation
    visibility. A revision that changes it replaces the executable document lifetime.
    """
    body = document.tree.select_one("body")
    return element_attrs(body).get("data-annotations", "overlay") if body else "overlay"


def shown_children(parent) -> list:
    """The elements directly in `parent` that the page doesn't hide."""
    return [
        child
        for child in parent.children
        if isinstance(child, turbohtml.Element) and "hidden" not in child.attrs
    ]


LAYOUTS = frozenset({"column", "workspace"})


def layout_names(box) -> list[str]:
    """The Layouts (`column`, `workspace`) a box carries, each its class without the
    `layout-` prefix."""
    return [
        name
        for token in box.attrs.get("class", [])
        if token.startswith("layout-")
        and (name := token.removeprefix("layout-")) in LAYOUTS
    ]


def view_members(tag: str, registry: Mapping) -> str | None:
    """The selector by which `tag`'s declaration (`views`) takes its views from its
    children, or None where it declares none."""
    entry = registry.get(tag)
    views = entry.get("views") if isinstance(entry, Mapping) else None
    return views.get("members") if isinstance(views, Mapping) else None


def layout_boxes(document: SourceDocument, registry: Mapping) -> list:
    """The document's shown Layout boxes (matching `browser/runtime/readings/declared-marks.ts`).
    When `main` carries a Layout, `main` alone is one; otherwise each shown child that
    carries one, and each shown Layout child inside a view of a direct `views` holder:
    a shown child its declared `views.members` selector matches."""
    main = document.tree.select_one("body > main")
    if main is None:
        return []
    if layout_names(main):
        return [main]
    boxes = [child for child in shown_children(main) if layout_names(child)]
    boxes += [
        box
        for holder in shown_children(main)
        if (members := view_members(holder.tag, registry))
        for view in shown_children(holder)
        if view.matches(members)
        for box in shown_children(view)
        if layout_names(box)
    ]
    return boxes


def page_layout(document: SourceDocument, registry: Mapping):
    """The Layouts the document's Layout boxes carry (`layout_boxes`), space-separated,
    or None.

    The parser reaches those boxes after it has begun painting the body, so delivery
    repeats their names on the root for the Layout's own body rules to read before the
    first paint."""
    names = []
    for box in layout_boxes(document, registry):
        for name in layout_names(box):
            if name not in names:
                names.append(name)
    return " ".join(names) or None
