"""Thin `turbohtml` wrapper for HTML source parsing, offset splicing, and raw-HTML
message checks in `leaf_dev`, with zero `src/leaf/` imports."""

from __future__ import annotations

import functools
import re
from html import escape

import turbohtml

from leaf_dev.page_io import kernel_registry

_ASCII_WHITESPACE = frozenset("\t\n\f\r ")
_PAGE_ALLOCATIONS = kernel_registry()["$authored"]["allocations"]


def source_index(source: str):
    """Map the parser's (line, column) positions back to offsets in `source`."""
    lines = [0, *(match.end() for match in re.finditer(r"\r\n?|\n", source))]
    return lambda line, column: lines[line - 1] + column


def splice(source, edits):
    """Return `source` (`str` or `bytes`) with non-overlapping `(start, end, text)`
    ranges replaced in linear time."""
    pieces = []
    at = 0
    for start, end, text in sorted(edits):
        pieces += (source[at:start], text)
        at = end
    pieces.append(source[at:])
    return source[:0].join(pieces)


def rel_tokens(attrs: dict) -> frozenset[str]:
    """The case-insensitive token set carried by one parsed `rel` attribute."""
    value = attrs.get("rel") or []
    tokens = value.split() if isinstance(value, str) else value
    return frozenset(token.lower() for token in tokens)


def _element_attrs(element) -> dict[str, str]:
    return {
        name: "" if value is None else str(value)
        for name, value in element.attrs.items()
    }


class SourceDocument:
    """Structural reading of authored HTML backed by `turbohtml`."""

    def __init__(self, source: str):
        self.html = source
        tree = turbohtml.parse(source, scripting=True, source_locations=True)
        assert isinstance(tree, turbohtml.Document)
        self.tree: turbohtml.Document = tree
        self.all_ids: list[str] = []
        self.lf_elements: list[dict] = []
        self.samples: list[dict] = []
        for child in tree.children:
            if isinstance(child, turbohtml.Element):
                self._index(child, in_svg=False)

    @functools.cached_property
    def _source_index(self):
        return source_index(self.html)

    def offsets(self, span) -> tuple[int, int]:
        """Character offsets `(start, end)` of a `turbohtml` span in `self.html`."""
        return (
            self._source_index(span.start_line, span.start_col),
            self._source_index(span.end_line, span.end_col),
        )

    @property
    def title(self) -> str:
        """The text of the document's first HTML `<title>` outside `<template>`."""
        for title in self.tree.find_all("title"):
            if title.namespace is turbohtml.Namespace.HTML and not title.closest(
                "template"
            ):
                words = re.split(f"[{''.join(_ASCII_WHITESPACE)}]", title.text)
                return " ".join(filter(None, words))
        return ""

    def meta_content(self, name: str) -> str:
        """Trimmed `content` of the first `<meta name=…>` matching `name`."""
        target = name.lower()
        for meta in self.tree.find_all("meta"):
            meta_name = meta.attrs.get("name")
            if isinstance(meta_name, str) and meta_name.lower() == target:
                content = meta.attrs.get("content")
                return content.strip() if isinstance(content, str) else ""
        return ""

    def _index(self, element, *, in_svg: bool) -> None:
        tag = element.tag
        located = element.source_location is not None
        if located and (tag.startswith("lf-") or element.attrs.get("id")):
            attrs = _element_attrs(element)
            if identity := attrs.get("id"):
                self.all_ids.append(identity)
            if tag.startswith("lf-"):
                self.lf_elements.append({"tag": tag, "attrs": attrs})
        if in_svg or (located and tag == "svg"):
            for child in element.children:
                if isinstance(child, turbohtml.Element):
                    self._index(child, in_svg=True)
            return
        for child in element.children:
            if isinstance(child, turbohtml.Element):
                self._index(child, in_svg=False)
        if located and tag == "template" and "data-sample" in element.attrs:
            self._add_sample(element)

    def _add_sample(self, template) -> None:
        attrs = _element_attrs(template)
        location = template.source_location
        content_start = self._source_index(
            location.start_tag.end_line, location.start_tag.end_col
        )
        content_end = (
            self._source_index(location.end_tag.start_line, location.end_tag.start_col)
            if location.end_tag
            else len(self.html)
        )
        body = "".join(
            f' {name}="{escape(value)}"'
            for name, value in attrs.items()
            if name in _PAGE_ALLOCATIONS
        )
        source = (
            '<!doctype html><html lang="en"><head>'
            '<meta name="viewport" content="width=device-width, initial-scale=1">'
            f"<title>{escape(attrs.get('id', 'Sample'))}</title></head>"
            f'<body{body}><main class="{escape(attrs.get("class") or "layout-column")}">'
            + "\n" * (location.start_tag.end_line - 1)
            + self.html[content_start:content_end]
            + "</main></body></html>"
        )
        self.samples.append({"attrs": attrs, "document": SourceDocument(source)})


@functools.cache
def _markdown_html():
    from markdown_it import MarkdownIt

    parser = MarkdownIt("gfm-like", {"html": True, "breaks": True})
    parser.disable("lheading")
    parser.block.ruler.at("code", lambda state, start, end, silent: False)
    return parser


def logged_fragment(event: dict) -> SourceDocument | None:
    """Parse raw HTML drawn by a logged agent message or edit, or None."""
    if (
        event["kind"] not in ("comment", "reply", "edit")
        or event.get("author") != "agent"
        or "text" not in event
    ):
        return None
    text = event["text"]
    if "<" not in text:
        return None
    parser = _markdown_html()
    env: dict = {}
    tokens = parser.parse(text, env)
    has_raw = any(
        token.type == "html_block"
        or any(child.type == "html_inline" for child in token.children or ())
        for token in tokens
    )
    if not has_raw:
        return None
    return SourceDocument(parser.renderer.render(tokens, parser.options, env))
