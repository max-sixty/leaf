"""CSS readings of authored HTML.

A sheet is parsed once, into a `CssReading`: `read_css` for a sheet delivered as its
author wrote it, whichever address delivers it, and `package_css` for one of a
package's. The reading holds what the sheet loads (`css_dependencies`), what no address
can deliver in it, what a browser drops from it, and where its URLs stand
(`CssReading.marked`), so capture, layer composition, delivery and export
(`rewrite_css`) take it rather than parse the text again. Three sheets are parsed more
than once: one that a check walks the rules of (`css_stylesheet`), one with a syntax
error to place, and a package's chrome.css, which `layer.chrome_restyle` rewrites.

Each stylesheet is parsed on its own, matching browser EOF recovery. Composition
serializes that reading before adding wrappers, so a missing delimiter cannot put
the wrapper or a later sheet inside this sheet's last block, string or comment.
"""

import re
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from leaf.base.findings import Finding
from leaf.source.capture_refusals import ArtifactError, capture_finding


def css_block(css):
    """What a block holds: the declarations it states, and the rules nested inside it. A
    style="" attribute is a block written without the braces around it."""
    import tinycss2

    return tinycss2.parse_blocks_contents(css, skip_comments=True, skip_whitespace=True)


@lru_cache(maxsize=32)
def css_stylesheet(css: str):
    """One independent stylesheet's read-only syntax tree, without its comments, for a
    check that walks its rules."""
    import tinycss2

    return tinycss2.parse_stylesheet(css, skip_comments=True)


def _dropped(nodes) -> tuple[Finding, ...]:
    """Each declaration or nested rule a browser drops from a parsed sheet that delivery
    reads whole, as `css-dropped`.

    The parser reads a stylesheet into its rules and their tokens, and delivery refuses
    what it can't read: an error token anywhere, or a malformed top-level rule. A
    rule's block it keeps as tokens, which a browser parses as declarations and
    nested rules, dropping each one that doesn't parse, such as `broken;` in
    `p { color: red; broken; }`. Those are what this reports, so no problem is
    reported by both.
    Advice, by the maintainer's decision: delivery reads such a sheet whole, so
    refusing it protects nothing of Leaf's, and the browser forgives the author's
    mistake."""
    errors = {}

    def walk(nodes):
        for node in nodes:
            if node.type in {"qualified-rule", "at-rule"} and node.content is not None:
                inner = css_block(node.content)
                for item in inner:
                    if item.type == "error":
                        errors.setdefault(
                            (item.source_line, item.source_column, item.message),
                            _placed("css-dropped", item, message=item.message),
                        )
                walk(inner)

    walk(nodes)
    return tuple(errors.values())


def _placed(code: str, node, **values) -> Finding:
    """A finding at a node's place in its sheet, whose name the reader adds."""
    return Finding(
        code,
        values={"row": node.source_line, "column": node.source_column, **values},
    )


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

    def rules(nodes):
        for node in nodes:
            if node.type == "declaration":
                yield from values(node.value)
            elif (
                node.type in ("qualified-rule", "at-rule") and node.content is not None
            ):
                yield from rules(css_block(node.content))

    yield from rules(css_stylesheet(css))


def _css_meaningful(tokens) -> list:
    return [item for item in tokens if item.type not in {"whitespace", "comment"}]


def _is_stylesheet_url(url: str) -> bool:
    """Whether an `@import` names a stylesheet. A URL no sheet may load is refused
    where the sheet's references are resolved, so it isn't refused here."""
    # Imported here: the URL reader loads a WHATWG URL parser, which `package run`,
    # reading only a sheet's declarations, never needs.
    from leaf.source.resource_urls import dependency_reference

    try:
        reference = dependency_reference(url, "/index.css")
    except ArtifactError:
        return True
    return reference is None or Path(reference[0]).suffix == ".css"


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


def _css_references(tokens, refused: list[Finding], invalid: list):
    """Yield each token in parsed CSS whose value is a URL the stylesheet loads, add
    each finding about one that it doesn't yield to `refused`, whose code says whether
    it refuses (`css-import`) or advises (`css-url`), and each parse error to
    `invalid`, which `CssReading` reports as the sheet's syntax error rather than a
    refused URL.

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
        if token.type == "error":
            invalid.append(token)
        elif token.type == "url":
            yield token
        elif token.type == "function" and token.lower_name == "url":
            values = _css_meaningful(token.arguments)
            if len(values) == 1 and values[0].type == "string":
                yield values[0]
            # A parse error among its arguments is the sheet's syntax error, which
            # the walk into them below records, so the url() isn't reported too.
            elif not any(value.type == "error" for value in values):
                refused.append(_placed("css-url", token))
        elif token.type == "function" and token.lower_name in {
            "image-set",
            "-webkit-image-set",
        }:
            yield from (item for item in token.arguments if item.type == "string")
        elif token.type == "at-rule" and token.lower_at_keyword == "import":
            # The prelude is read here once, and a refused import loads nothing, so
            # its URLs are neither followed nor refused again.
            values = _css_meaningful(token.prelude)
            before = (len(refused), len(invalid))
            imported = list(_css_references(token.prelude, refused, invalid))
            if values and values[0].type == "string":
                imported.insert(0, values[0])
            if (len(refused), len(invalid)) != before:
                continue
            if not imported or not _is_stylesheet_url(imported[0].value):
                refused.append(capture_finding("css-import"))
                continue
            yield from imported
            continue
        for attribute in _CSS_HOLDS.get(token.type, ()):
            if (nested := getattr(token, attribute)) is not None:
                yield from _css_references(nested, refused, invalid)


def _parse_css(source: str, declarations: bool):
    """A stylesheet, or with `declarations` the body of a `style` attribute."""
    import tinycss2

    if declarations:
        return tinycss2.parse_declaration_list(source)
    return tinycss2.parse_stylesheet(source)


# Stands on either side of each URL in `CssReading.marked`. No parsed sheet holds one,
# since CSS reads a NUL as U+FFFD.
_MARK = "\0"


@dataclass(frozen=True)
class CssReading:
    """What one parse of a stylesheet says, for every address that delivers it.

    `text` is the sheet, and `marked` its serialization with a `_MARK` on either side of
    each URL it loads, which concatenates and nests as the text does. The rest is empty
    in a sheet Leaf composed (`composed_css`), whose parts were checked as each was read.
    `references` holds each URL as `_css_references` finds it.
    `invalid` holds each syntax error and `refused` each reference that no address can
    deliver. `advice` holds what delivery carries as written but a browser drops: a url()
    of two values, and, unless the sheet is `invalid` and its later rules misread, each
    declaration or rule that doesn't parse (`_dropped`). `resets` holds the line of each
    universal reset, with the names of the layers around it (`unlayered_resets`).
    A finding here names no sheet, since every sheet with the same text shares it."""

    text: str
    marked: str
    declarations: bool = False
    references: tuple[str, ...] = ()
    invalid: tuple[Finding, ...] = ()
    refused: tuple[Finding, ...] = ()
    advice: tuple[Finding, ...] = ()
    resets: tuple[tuple[int, tuple[str, ...]], ...] = ()

    def errors(self, sheet: str) -> list[Finding]:
        """Every syntax error in it: what delivery can't read, or else what it reads
        but a browser drops. `sheet` names it as `css_dependencies` does."""
        return [
            finding.but(values={"sheet": sheet})
            for finding in self.invalid or self.advice
        ]


def composed_css(marked: str) -> CssReading:
    """The reading of a sheet made by joining the `marked` text of others, each of which
    was read whole."""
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
    import tinycss2

    nodes = _parse_css(source, declarations)
    references, refused, invalid, advice = _mark_urls(nodes, declarations)
    if not declarations and (invalid or advice):
        # The parser places an unfinished rule at its last token, so a comment after it
        # would move the line a finding names.
        plain = tinycss2.parse_stylesheet(source, skip_comments=True)
        *_, invalid, advice = _mark_urls(plain)
    return CssReading(
        text=source,
        marked=tinycss2.serialize(nodes)
        if references and not (invalid or refused)
        else source.replace(_MARK, "\ufffd"),
        declarations=declarations,
        references=references,
        refused=refused,
        invalid=invalid,
        advice=advice,
        resets=() if invalid or declarations else tuple(_resets(nodes)),
    )


@lru_cache(maxsize=512)
def package_css(source: str) -> tuple[tuple[Finding, ...], tuple]:
    """A package's sheet, whose comments no page receives: every syntax error in it, as
    `CssReading.errors` gives them, and its `@import` rules interleaved with the text
    between them, marked as `CssReading.marked` is."""
    import tinycss2

    nodes = tinycss2.parse_stylesheet(source, skip_comments=True)
    _, _, invalid, advice = _mark_urls(nodes)
    if invalid:
        return invalid, tuple(filter(is_import, nodes))
    return advice, tuple(
        node if is_import(node) else tinycss2.serialize([node]) for node in nodes
    )


def is_import(node) -> bool:
    return node.type == "at-rule" and node.lower_at_keyword == "import"


def _mark_urls(nodes, declarations: bool = False) -> tuple:
    """Mark each URL that a sheet's parsed nodes load, in place, so that they serialize
    as `CssReading.marked`. Returns its `references`, `refused`, `invalid` and
    `advice`."""
    found: list[Finding] = []
    errors: list = []
    tokens = list(_css_references(nodes, found, errors))
    for token in tokens:
        token.representation = f"{_MARK}{token.representation}{_MARK}"
    invalid = {
        (node.source_line, node.source_column, node.message): _placed(
            "css-syntax", node, message=node.message
        )
        for node in errors
    }
    advice = [finding for finding in found if not finding.refuses]
    # What a style attribute's list of declarations drops is an error in it.
    if not (errors or declarations):
        advice += _dropped(nodes)
    return (
        tuple(token.value for token in tokens),
        tuple(finding for finding in found if finding.refuses),
        tuple(invalid.values()),
        tuple(advice),
    )


def css_dependencies(
    source: str,
    sheet: str,
    declarations: bool = False,
    refused: list[Finding] | None = None,
) -> tuple[str, ...]:
    """The URLs a stylesheet loads, collecting what delivery can't read in
    it as `resource_urls.javascript_imports` does: each syntax error, and each URL no
    address can deliver. `sheet` names the stylesheet as its author finds it: a file's
    path, the page's <style>, or one element's style attribute."""
    reading = read_css(source, declarations)
    problems = [
        *(finding.but(values={"sheet": sheet}) for finding in reading.invalid),
        *(finding.but(values={"file": sheet}) for finding in reading.refused),
    ]
    if refused is not None:
        refused.extend(problems)
    elif problems:
        raise ArtifactError(problems)
    return reading.references


def css_drops(
    source: str, sheet: str, declarations: bool = False
) -> tuple[Finding, ...]:
    """What a browser drops from a sheet delivery reads whole (`CssReading.advice`), and
    nothing from one it can't, whose syntax error `css_dependencies` reports. `sheet`
    names it as `css_dependencies` does."""
    reading = read_css(source, declarations)
    if reading.invalid:
        return ()
    return tuple(finding.but(values={"sheet": sheet}) for finding in reading.advice)


_RESET_PROPERTIES = frozenset(
    {
        "all",
        "margin",
        "margin-top",
        "margin-right",
        "margin-bottom",
        "margin-left",
        "margin-inline",
        "margin-inline-start",
        "margin-inline-end",
        "margin-block",
        "margin-block-start",
        "margin-block-end",
        "padding",
        "padding-top",
        "padding-right",
        "padding-bottom",
        "padding-left",
        "padding-inline",
        "padding-inline-start",
        "padding-inline-end",
        "padding-block",
        "padding-block-start",
        "padding-block-end",
        "border",
        "border-width",
        "border-top",
        "border-right",
        "border-bottom",
        "border-left",
        "border-inline",
        "border-block",
        "border-top-width",
        "border-right-width",
        "border-bottom-width",
        "border-left-width",
    }
)

_CONDITIONAL_GROUP_AT_RULES = frozenset({"media", "supports", "container", "document"})


def _has_bare_universal_selector(prelude) -> bool:
    """Whether a qualified rule's comma-separated selector list contains a bare
    universal selector (`*`, `*::before`, `*::after`, `*:before`, `*:after`)."""
    groups: list[list] = [[]]
    for token in prelude:
        if token.type == "literal" and token.value == ",":
            groups.append([])
        elif token.type not in {"whitespace", "comment"}:
            groups[-1].append(token)
    for group in groups:
        if not group or group[0].type != "literal" or group[0].value != "*":
            continue
        rest = group[1:]
        if not rest:
            return True
        if (
            len(rest) == 2
            and rest[0].type == "literal"
            and rest[0].value == ":"
            and rest[1].type == "ident"
            and rest[1].lower_value in {"before", "after"}
        ):
            return True
        if (
            len(rest) == 3
            and rest[0].type == "literal"
            and rest[0].value == ":"
            and rest[1].type == "literal"
            and rest[1].value == ":"
            and rest[2].type == "ident"
            and rest[2].lower_value in {"before", "after"}
        ):
            return True
    return False


def _resets(nodes, layers: tuple[str, ...] = ()) -> Iterator[tuple[int, tuple]]:
    """The line of each universal reset among a sheet's rules, with the outermost part
    of each layer name around it."""
    import tinycss2

    for node in nodes:
        if node.type not in ("at-rule", "qualified-rule") or node.content is None:
            continue
        if node.type == "at-rule":
            layer = node.lower_at_keyword == "layer"
            if layer or node.lower_at_keyword in _CONDITIONAL_GROUP_AT_RULES:
                yield from _resets(
                    tinycss2.parse_rule_list(node.content, skip_comments=True),
                    (*layers, _outer_layer(node.prelude)) if layer else layers,
                )
        elif _has_bare_universal_selector(node.prelude) and any(
            item.type == "declaration" and item.lower_name in _RESET_PROPERTIES
            for item in css_block(node.content)
        ):
            yield node.source_line, layers


def _outer_layer(prelude) -> str:
    """The first part of the name a `@layer` block gives, or nothing where it gives none."""
    first = next(iter(_css_meaningful(prelude)), None)
    return first.lower_value if first is not None and first.type == "ident" else ""


def unlayered_resets(
    source: str,
    sheet: str,
    declarations: bool = False,
    *,
    safe_layers: Iterable[str] = (),
) -> tuple[Finding, ...]:
    """Each universal CSS reset (`* { margin/padding/border/all: … }`) outside
    `safe_layers` in an authored stylesheet (`unlayered-reset`, advice).

    Leaf layers its Layouts, theme, and widget rules under `@layer` (`layer.py`), so a
    universal reset outside the early page layers (`PAGE_RESET_LAYER`,
    `PAGE_BASE_LAYER`) overrides every widget's spacing and borders, while a benign
    `* { box-sizing: border-box; }` or a reset wrapped in a safe layer does not."""
    safe = frozenset(safe_layers)
    rows = dict.fromkeys(
        row
        for row, layers in read_css(source, declarations).resets
        if safe.isdisjoint(layers)
    )
    return tuple(
        Finding("unlayered-reset", values={"sheet": sheet, "row": row}) for row in rows
    )


def rewrite_css(reading: CssReading, address) -> str:
    """Re-address every URL a stylesheet loads through `address`, the rest byte-for-byte.

    `address` takes a URL as written and returns its replacement, or None when
    unavailable: the containing declaration or import is then omitted. Other
    declarations, including the enclosing layout rules, remain.
    """
    import tinycss2
    from tinycss2.serializer import serialize_string_value

    if reading.refused or reading.invalid:
        raise ArtifactError(
            [
                *(
                    finding.but(values={"sheet": "stylesheet"})
                    for finding in reading.invalid
                ),
                *reading.refused,
            ]
        )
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
    import tinycss2

    def available(entries):
        kept = []
        for entry in entries:
            # A declaration the browser drops, such as `broken;`, parses as an error
            # node, which can't be serialized; drop it as the browser does.
            if entry.type == "error":
                continue
            if entry.type == "declaration" or is_import(entry):
                if any(
                    token.value in omitted for token in _css_references([entry], [], [])
                ):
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
