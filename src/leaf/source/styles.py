"""CSS readings of authored HTML.

A sheet is parsed once, into a `CssReading`: `read_css` for a sheet delivered as its
author wrote it, whichever address delivers it, and `package_css` for one of a
package's. The reading holds what the sheet loads and where its URLs stand
(`CssReading.marked`), so capture, layer composition, delivery and export
(`rewrite_css`) take it rather than parse the text again. What needs a sheet's rules
still parses it: a check that walks them (`css_stylesheet`), what a browser drops
(`css_drops`), a URL to omit, and `layer.chrome_restyle`.

A sheet the parser can't read whole, as where it ends inside a string, can't be
re-addressed or wrapped in a layer, so capture and composition refuse it
(`css_syntax`). What only a browser drops, such as `broken;` in a sheet's rule, is
advice (`css_drops`).

Each stylesheet is parsed on its own, matching browser EOF recovery. Composition
serializes that reading before adding wrappers, so a missing delimiter cannot put
the wrapper or a later sheet inside this sheet's last block, string or comment.
"""

import re
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass
from functools import lru_cache

import tinycss2
from tinycss2.serializer import serialize_string_value

from leaf.base.findings import Finding


def css_block(css):
    """What a block holds: the declarations it states, and the rules nested inside it. A
    style="" attribute is a block written without the braces around it."""
    return tinycss2.parse_blocks_contents(css, skip_comments=True, skip_whitespace=True)


@lru_cache(maxsize=32)
def css_stylesheet(css: str):
    """One independent stylesheet's read-only syntax tree, without its comments, for a
    check that walks its rules."""
    return tinycss2.parse_stylesheet(css, skip_comments=True)


def _placed(code: str, sheet: str, node) -> Finding:
    return Finding(
        code,
        values={
            "sheet": sheet,
            "row": node.source_line,
            "column": node.source_column,
            "message": node.message,
        },
    )


def css_tokens(nodes) -> Iterator:
    """Each of `nodes` and, at any depth, what it holds."""
    for node in nodes:
        yield node
        for attribute in _CSS_HOLDS.get(node.type, ()):
            if (held := getattr(node, attribute)) is not None:
                yield from css_tokens(held)


def css_declarations(nodes) -> Iterator:
    """Each declaration among a sheet's `nodes`, at any depth of nested rules."""
    for node in nodes:
        if node.type == "declaration":
            yield node
        elif node.type in ("qualified-rule", "at-rule") and node.content is not None:
            yield from css_declarations(css_block(node.content))


def _parse_errors(nodes) -> list:
    """Each error the parser met, anywhere among a sheet's nodes and their tokens."""
    return [node for node in css_tokens(nodes) if node.type == "error"]


def css_syntax(
    source: str, sheet: str, declarations: bool = False
) -> tuple[Finding, ...]:
    """Each syntax error that keeps delivery from reading a sheet whole. `sheet` names
    it to its author."""
    return tuple(
        _placed("css-syntax", sheet, node)
        for node in _parse_errors(_parse_css(source, declarations, skip_comments=True))
    )


@lru_cache(maxsize=512)
def css_drops(
    source: str, sheet: str, declarations: bool = False
) -> tuple[Finding, ...]:
    """Each rule and declaration a browser drops from a sheet, since it doesn't parse,
    as `leaf page inspect` and the checks list them. `sheet` names the sheet to
    its author.

    Advice, by the maintainer's decision: delivery reads such a sheet whole, so
    refusing it protects nothing of Leaf's."""
    found: dict[tuple, Finding] = {}

    def walk(nodes):
        for node in nodes:
            if node.type == "error":
                found.setdefault(
                    (node.source_line, node.source_column, node.message),
                    _placed("css-dropped", sheet, node),
                )
            elif (
                node.type in {"qualified-rule", "at-rule"} and node.content is not None
            ):
                walk(css_block(node.content))

    # The parser places an unfinished rule at its last token, so a comment after it
    # would move the line a finding names.
    walk(_parse_css(source, declarations, skip_comments=True))
    return tuple(found.values())


# How a sheet or module sets a custom property by name: a declaration, an `@property`,
# or the name as a string, as `style.setProperty("--x", …)` writes it. A template
# literal that builds names from a prefix (`--lf-pane-${side}`) sets every name with
# that prefix.
_SETS_PROPERTY = re.compile(
    r"(--[\w-]+)\s*:|@property\s+(--[\w-]+)|[\"'`](--[\w-]+)[\"'`]"
)
_BUILDS_PROPERTY = re.compile(r"`(--[\w-]+)\$\{")


def set_properties(texts: Iterable[str]) -> tuple[frozenset[str], tuple[str, ...]]:
    """The custom properties these sheets and modules set by name, and the prefixes
    they build names from. A reading of text, not of a parsed sheet, so it over-counts:
    a name a comment mentions counts as set, and only a read nothing names is missed."""
    names, prefixes = set(), set()
    for text in texts:
        names |= {"".join(match) for match in _SETS_PROPERTY.findall(text)}
        prefixes |= set(_BUILDS_PROPERTY.findall(text))
    return frozenset(names), tuple(sorted(prefixes))


def unguarded_reads(
    css: str, is_set: Callable[[str], bool]
) -> Iterator[tuple[str, int]]:
    """Each `var(--name)` in a declaration's value that computes to nothing, as its name
    and line: one with no fallback whose name `is_set` refuses. Such a declaration is
    invalid at computed-value time, so the property falls back to what it inherits or
    its initial value, and the page shows no sign of it. A fallback is read only when
    its own `var()`'s name is unset, since a browser substitutes it only then: in
    `var(--present, var(--missing))` nothing reads `--missing` while `--present` is
    set. A rule's prelude, such as `@supports (color: var(--probe))`, tests syntax
    rather than reading the property, so only declarations, at any depth of nested
    rules, are read."""

    def values(nodes):
        for node in nodes:
            if node.type == "function" and node.lower_name == "var":
                arguments = [
                    item
                    for item in node.arguments
                    if item.type not in ("whitespace", "comment")
                ]
                if arguments and arguments[0].type == "ident":
                    name = arguments[0].value
                    if is_set(name):
                        continue
                    if len(arguments) == 1:
                        yield name, node.source_line
                        continue
            for part in ("content", "arguments"):
                inner = getattr(node, part, None)
                if isinstance(inner, list):
                    yield from values(inner)

    for declaration in css_declarations(css_stylesheet(css)):
        yield from values(declaration.value)


def _css_meaningful(tokens) -> list:
    return [item for item in tokens if item.type not in {"whitespace", "comment"}]


# The nodes of tinycss2's tree that hold others, and where: every other is a leaf, as
# nearly all of a sheet's tokens are.
_CSS_HOLDS = {
    "qualified-rule": ("prelude", "content"),
    "at-rule": ("prelude", "content"),
    "declaration": ("value",),
    "function": ("arguments",),
    "() block": ("content",),
    "[] block": ("content",),
    "{} block": ("content",),
}


def _css_references(tokens):
    """Yield each token in parsed CSS whose value is a URL the stylesheet loads.

    Those are a `url()` in either spelling, a string argument of `image-set()`, and
    the string form of a top-level `@import`. An `@import` nested in a block is
    ignored in either spelling, as a browser ignores it: tinycss2 reads one as a bare
    at-keyword inside the block's content rather than as a rule, and everything up to
    its `;` is skipped. The tokens are the parser's own, so a caller that rewrites one
    and serializes the tree changes that URL and nothing else.
    """
    nested_import = False
    for token in tokens:
        if nested_import:
            nested_import = not (token.type == "literal" and token.value == ";")
            continue
        if token.type == "at-keyword" and token.lower_value == "import":
            nested_import = True
            continue
        if token.type == "url":
            yield token
        elif token.type == "function" and token.lower_name == "url":
            values = _css_meaningful(token.arguments)
            # A modifier may follow it, as in `url("a.png" cross-origin(anonymous))`.
            if values and values[0].type == "string":
                yield values[0]
        elif token.type == "function" and token.lower_name in {
            "image-set",
            "-webkit-image-set",
        }:
            yield from (item for item in token.arguments if item.type == "string")
        elif is_import(token):
            values = _css_meaningful(token.prelude)
            if values and values[0].type == "string":
                yield values[0]
            yield from _css_references(token.prelude)
            continue
        for attribute in _CSS_HOLDS.get(token.type, ()):
            if (nested := getattr(token, attribute)) is not None:
                yield from _css_references(nested)


def _parse_css(source: str, declarations: bool, *, skip_comments: bool = False):
    """A stylesheet, or with `declarations` the body of a `style` attribute."""
    parse = (
        tinycss2.parse_declaration_list if declarations else tinycss2.parse_stylesheet
    )
    return parse(source, skip_comments=skip_comments)


# Stands on either side of each URL in `CssReading.marked`. No parsed sheet holds one,
# since CSS reads a NUL as U+FFFD.
_MARK = "\0"


@dataclass(frozen=True)
class CssReading:
    """What one parse of a stylesheet says, for every address that delivers it.

    `text` is the sheet, and `marked` its serialization with a `_MARK` on either side of
    each URL it loads, which concatenates and nests as the text does. `references` holds
    each URL as `_css_references` finds it, and none in a sheet Leaf composed
    (`composed_css`), whose parts were read as each was composed. A `broken` sheet is
    one the parser couldn't read whole (`css_syntax`), so nothing in it is marked."""

    text: str
    marked: str
    declarations: bool = False
    references: tuple[str, ...] = ()
    broken: bool = False

    def errors(self, sheet: str) -> tuple[Finding, ...]:
        """What keeps delivery from reading it whole (`css_syntax`)."""
        return css_syntax(self.text, sheet, self.declarations) if self.broken else ()


def composed_css(marked: str) -> CssReading:
    """The reading of a sheet made by joining the `marked` text of others."""
    return CssReading(marked.replace(_MARK, ""), marked)


def read_css(source: str, declarations: bool = False) -> CssReading:
    """Read a stylesheet delivered as written, or with `declarations` the body of a
    `style` attribute, kept by its text rather than by the address that delivers it."""
    return _read_css(source, declarations)


# A sheet's text is the same for every revision that captured it, while the address it
# is delivered at names one revision. The bound is in entries: a document's `style`
# attributes are sheets too.
@lru_cache(maxsize=512)
def _read_css(source: str, declarations: bool) -> CssReading:
    nodes = _parse_css(source, declarations)
    broken = bool(_parse_errors(nodes))
    references = () if broken else _mark_urls(nodes)
    return CssReading(
        text=source,
        marked=tinycss2.serialize(nodes)
        if references
        else source.replace(_MARK, "\ufffd"),
        declarations=declarations,
        references=references,
        broken=broken,
    )


@lru_cache(maxsize=512)
def package_css(source: str) -> tuple[bool, tuple]:
    """Whether a package's sheet is one the parser couldn't read whole (`css_syntax`),
    and its `@import` rules, interleaved in a sheet that is whole with the text between
    them, marked as `CssReading.marked` is and without its comments, which no page
    receives."""
    nodes = tinycss2.parse_stylesheet(source, skip_comments=True)
    if _parse_errors(nodes):
        return True, tuple(filter(is_import, nodes))
    _mark_urls(nodes)
    return False, tuple(
        node if is_import(node) else tinycss2.serialize([node]) for node in nodes
    )


def is_import(node) -> bool:
    return node.type == "at-rule" and node.lower_at_keyword == "import"


def _mark_urls(nodes) -> tuple[str, ...]:
    """Mark each URL that a sheet's parsed nodes load, in place, so that they serialize
    as `CssReading.marked`, and return the URLs."""
    tokens = list(_css_references(nodes))
    for token in tokens:
        token.representation = f"{_MARK}{token.representation}{_MARK}"
    return tuple(token.value for token in tokens)


def rewrite_css(reading: CssReading, address) -> str:
    """Re-address every URL a stylesheet loads through `address`, the rest byte-for-byte.

    `address` takes a URL as written and returns its replacement, or None when
    unavailable: the containing declaration or import is then omitted. Other
    declarations, including the enclosing layout rules, remain.
    """
    # Every other piece is a URL's token as the sheet writes it.
    pieces = reading.marked.split(_MARK)
    tokens = [tinycss2.parse_one_component_value(piece) for piece in pieces[1::2]]
    targets = {token.value: address(token.value) for token in tokens}
    if all(target == value for value, target in targets.items()):
        return reading.text
    if omitted := {value for value, target in targets.items() if target is None}:
        # A URL in neither a declaration nor an import stays as written.
        held = {**targets, **{value: value for value in omitted}}
        return rewrite_css(_without(reading, omitted), held.__getitem__)
    for index, token in enumerate(tokens):
        if (target := targets[token.value]) != token.value:
            quoted = f'"{serialize_string_value(target)}"'
            pieces[2 * index + 1] = f"url({quoted})" if token.type == "url" else quoted
    return "".join(pieces)


def _without(reading: CssReading, omitted: set[str]) -> CssReading:
    """The sheet without each declaration and import that loads a URL of `omitted`, which
    only a parse of it can find the ends of."""

    def available(entries):
        kept = []
        for entry in entries:
            # A declaration the browser drops, such as `broken;`, parses as an error
            # node, which can't be serialized; drop it as the browser does.
            if entry.type == "error":
                continue
            if entry.type == "declaration" or is_import(entry):
                if any(token.value in omitted for token in _css_references([entry])):
                    continue
            elif getattr(entry, "content", None) is not None:
                children = available(tinycss2.parse_blocks_contents(entry.content))
                entry.content = tinycss2.parse_component_value_list(
                    tinycss2.serialize(children)
                )
            kept.append(entry)
        return kept

    kept = tinycss2.serialize(available(_parse_css(reading.text, reading.declarations)))
    return read_css(kept, reading.declarations)
