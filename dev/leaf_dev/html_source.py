"""HTML offset splicing and raw-HTML message checks in `leaf_dev`."""

from __future__ import annotations

import functools
import re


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


@functools.cache
def _markdown_html():
    from markdown_it import MarkdownIt

    parser = MarkdownIt("gfm-like", {"html": True, "breaks": True, "linkify": False})
    parser.disable("lheading")
    parser.block.ruler.at("code", lambda state, start, end, silent: False)
    return parser


def logged_fragment(event: dict) -> bool:
    """Whether a logged agent message or edit draws raw HTML."""
    if (
        event["kind"] not in ("comment", "reply", "edit")
        or event.get("author") != "agent"
        or "text" not in event
    ):
        return False
    text = event["text"]
    if "<" not in text:
        return False
    parser = _markdown_html()
    tokens = parser.parse(text, {})
    return any(
        token.type == "html_block"
        or any(child.type == "html_inline" for child in token.children or ())
        for token in tokens
    )
