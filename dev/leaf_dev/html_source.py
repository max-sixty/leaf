"""HTML offset splicing in `leaf_dev`."""

from __future__ import annotations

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
