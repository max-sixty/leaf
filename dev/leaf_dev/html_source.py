"""Thin `turbohtml` wrapper for HTML source parsing, offset splicing, and raw-HTML
message checks in `leaf_dev`, with zero `src/leaf/` imports."""

from __future__ import annotations

import functools
import re

import turbohtml

_ASCII_WHITESPACE = frozenset("\t\n\f\r ")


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


class SourceDocument:
    """Structural reading of authored HTML backed by `turbohtml`."""

    def __init__(self, source: str):
        self.html = source
        tree = turbohtml.parse(source, scripting=True, source_locations=True)
        assert isinstance(tree, turbohtml.Document)
        self.tree: turbohtml.Document = tree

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

    @property
    def all_ids(self) -> list[str]:
        """Every non-empty authored `id` attribute outside `<template>` descendants."""
        return [
            identity
            for element in self.tree.select("[id]")
            if element.source_location is not None
            and not (element.parent and element.parent.closest("template"))
            and isinstance(identity := element.attrs.get("id"), str)
            and identity
        ]

    def meta_content(self, name: str) -> str:
        """Trimmed `content` of the first `<meta name=…>` matching `name`."""
        target = name.lower()
        for meta in self.tree.find_all("meta"):
            meta_name = meta.attrs.get("name")
            if isinstance(meta_name, str) and meta_name.lower() == target:
                content = meta.attrs.get("content")
                return content.strip() if isinstance(content, str) else ""
        return ""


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
