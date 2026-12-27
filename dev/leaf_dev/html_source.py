"""Thin `turbohtml` wrapper for HTML source parsing, offset splicing, and raw-HTML
message checks in `leaf_dev`."""

from __future__ import annotations

import functools
import re

import turbohtml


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


class SourceDocument:
    """Structural reading of authored HTML backed by `turbohtml`."""

    def __init__(self, source: str):
        self.html = source
        tree = turbohtml.parse(source, scripting=True, source_locations=True)
        assert isinstance(tree, turbohtml.Document)
        self.tree: turbohtml.Document = tree


@functools.cache
def _markdown_html():
    from markdown_it import MarkdownIt

    parser = MarkdownIt("gfm-like", {"html": True, "breaks": True, "linkify": False})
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
