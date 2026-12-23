"""Canonical CSS convention and selector-cost linter shared by `leaf package check`
and repository checks (`leaf-dev lint`).

Parses each stylesheet once with `tinycss2` and enforces the CSS rules that govern
both bundled and author packages (as well as `browser/`, `docs/`, and `examples/`
where applicable), so every package passes one rule implementation.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from dataclasses import dataclass
from functools import cache

import tinycss2

from leaf.base.findings import Finding
from leaf.base.schema import ASSETS
from leaf.source.styles import css_block, css_stylesheet

_COMMENT_RE = re.compile(r"/\*[\s\S]*?\*/")
_WS_RE = re.compile(r"\s+")

MOTION_PROPERTIES = frozenset(
    {
        "animation",
        "animation-delay",
        "animation-duration",
        "animation-name",
        "animation-timing-function",
        "transition",
        "transition-delay",
        "transition-duration",
        "transition-property",
        "transition-timing-function",
    }
)
_SUPPRESSED_MOTION_RE = re.compile(
    r"^(?:none|0(?:m?s)?)(?:\s*,\s*(?:none|0(?:m?s)?))*$", re.IGNORECASE
)
_HOVER_PAINT_RE = re.compile(
    r"^(?:color|background(?:-color|-image)?|border(?:-[a-z-]+)?-color|border"
    r"|box-shadow|outline(?:-color)?|text-decoration(?:-color)?|filter|fill|stroke)$"
)

_SHADOW_PSEUDO_RE = re.compile(
    r"::(?:details-content|placeholder|file-selector-button)\b"
)
_READS_FOCUS_RE = re.compile(r":focus")
_ATTRIBUTE_OR_STRING_RE = re.compile(r"\[[^\]]*\]|\"[^\"]*\"|'[^']*'")
_FROM_END_PSEUDO_RE = re.compile(
    r":(?:nth-last-child|nth-last-of-type)\(|:last-of-type\b"
)
_NAMED_WIDGET_RE = re.compile(r"(?<![\w-])lf-|:host\b")
_SCOPE_RE = re.compile(r":scope\b")
_JOIN_RE = re.compile(r"\s*([>+~])\s*|\s+")

_LEGACY_SIZE_FEATURE_RE = re.compile(
    r"^(?:min|max)-(?:width|height|inline-size|block-size)$"
)
_SIZE_FEATURE_RE = re.compile(
    r"^(?:(?:min|max)-)?(?:width|height|inline-size|block-size)$"
)
_INLINE_WIDTH_FEATURE_RE = re.compile(r"^(?:(?:min|max)-)?(?:width|inline-size)$")
_ALLOWED_BREAKPOINT_UNITS = frozenset({"rem", "em"})
_HOST_CONTEXT_RE = re.compile(r":host-context\s*\(")
_DEFINED_PSEUDO_RE = re.compile(r"(?<!:):defined\b", re.IGNORECASE)


@cache
def layout_classes() -> frozenset[str]:
    """Layout classes owned by `browser/layouts.css`."""
    text = _COMMENT_RE.sub("", (ASSETS / "layouts.css").read_text(encoding="utf-8"))
    return frozenset(re.findall(r"\.(layout-[a-z-]+)", text))


@cache
def layout_class_re() -> re.Pattern[str]:
    """Matches any of `layout_classes` as a whole word."""
    names = "|".join(re.escape(name) for name in sorted(layout_classes()))
    return re.compile(rf"\b({names})\b")


def _var_reads(tokens) -> list[str]:
    found: list[str] = []
    for tok in tokens:
        if tok.type == "function":
            if tok.lower_name == "var":
                for arg in tok.arguments:
                    if arg.type == "ident" and arg.value.startswith("--"):
                        found.append(arg.value)
                        break
            found.extend(_var_reads(tok.arguments))
        elif tok.type in ("() block", "[] block", "{} block"):
            found.extend(_var_reads(tok.content))
    return found


def _collect_var_consumers(nodes, consumers: dict[str, set[str]]) -> None:
    for node in nodes:
        if node.type == "declaration":
            target = node.name if node.name.startswith("--") else node.lower_name
            for var in _var_reads(node.value):
                consumers.setdefault(var, set()).add(target)
        elif node.type in ("qualified-rule", "at-rule") and node.content is not None:
            _collect_var_consumers(css_block(node.content), consumers)


def motion_vars_from_css(
    texts: Iterable[str], seed: frozenset[str] = frozenset()
) -> frozenset[str]:
    """Custom properties consumed transitively by any CSS motion property."""
    consumers: dict[str, set[str]] = {}
    for raw in texts:
        _collect_var_consumers(css_stylesheet(raw), consumers)
    motion_vars = set(seed)
    changed = True
    while changed:
        changed = False
        for prop, targets in consumers.items():
            if prop in motion_vars:
                continue
            if any(t in MOTION_PROPERTIES or t in motion_vars for t in targets):
                motion_vars.add(prop)
                changed = True
    return frozenset(motion_vars)


@cache
def shipped_motion_vars() -> frozenset[str]:
    """Motion custom properties declared or consumed by Leaf's shipped browser sheets."""
    texts = [
        p.read_text(encoding="utf-8", errors="replace")
        for p in sorted(ASSETS.rglob("*.css"))
        if "vendor" not in p.parts
    ]
    return motion_vars_from_css(texts)


def _serialize(tokens) -> str:
    return _WS_RE.sub(" ", tinycss2.serialize(tokens)).strip()


def _split_top(text: str, separators: str) -> list[str]:
    parts: list[str] = []
    depth = 0
    start = 0
    quote: str | None = None
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if quote:
            if ch == "\\":
                i += 1
            elif ch == quote:
                quote = None
        elif ch in ('"', "'"):
            quote = ch
        elif ch in ("(", "["):
            depth += 1
        elif ch in (")", "]"):
            depth -= 1
        elif depth == 0 and ch in separators:
            piece = text[start:i].strip()
            if piece:
                parts.append(piece)
            start = i + 1
        i += 1
    tail = text[start:].strip()
    if tail:
        parts.append(tail)
    return parts


def _expand_selectors(prelude: str, parents: list[str]) -> list[str]:
    written = _split_top(prelude, ",")
    if not parents:
        return written
    if len(parents) == 1 and len(_split_top(parents[0], " >+~")) == 1:
        outer = parents[0]
    else:
        outer = f":is({', '.join(parents)})"
    return [
        one.replace("&", outer) if "&" in one else f"{outer} {one}" for one in written
    ]


def _simple_selectors(compound: str) -> list[str]:
    parts = [""]
    depth = 0
    for ch in compound:
        if depth == 0 and ch in ".#[:*&" and parts[-1] not in ("", ":"):
            parts.append("")
        parts[-1] += ch
        if ch in ("(", "["):
            depth += 1
        elif ch in (")", "]"):
            depth -= 1
    return [p for p in parts if p]


def _pseudo_args(pseudo: str) -> list[list[str]]:
    inner = pseudo[pseudo.index("(") + 1 : -1]
    return [_split_top(each, " >+~") for each in _split_top(inner, ",")]


def _names_element(compound: str) -> bool:
    for part in _simple_selectors(compound):
        if re.match(r"^[A-Za-z.#[&_\\-]", part):
            return True
        if part.startswith((":is(", ":where(")):
            args = _pseudo_args(part)
            if args and all(each and _names_element(each[-1]) for each in args):
                return True
    return False


def _only_has(compound: str) -> bool:
    def alone(part: str) -> bool:
        if part.startswith(":has("):
            return True
        if part.startswith((":is(", ":where(", ":not(")):
            args = _pseudo_args(part)
            return bool(args) and all(
                len(each) == 1 and _only_has(each[0]) for each in args
            )
        return False

    parts = [p for p in _simple_selectors(compound) if p != "*"]
    return bool(parts) and all(alone(p) for p in parts)


def _is_keyed_compound(compound: str) -> bool:
    for part in _simple_selectors(compound):
        if part[0] in ".#[":
            return True
        if part.startswith((":is(", ":where(")):
            args = _pseudo_args(part)
            if args and all(each and _is_keyed_compound(each[-1]) for each in args):
                return True
    return False


def _is_rare_compound(compound: str) -> bool:
    for part in _simple_selectors(compound):
        if part[0] in ".#[":
            return True
        if part in ("html", "body", ":root"):
            return True
        if re.match(r"^[A-Za-z]", part) and "-" in part:
            return True
        if part.startswith((":is(", ":where(")):
            inner = part[part.index("(") + 1 : -1]
            branches = _split_top(inner, ",")
            if branches and all(
                any(_is_rare_compound(c) for c in _split_top(each, " >+~"))
                for each in branches
            ):
                return True
    return False


def _strip_arguments(selector: str) -> str:
    out: list[str] = []
    depth = 0
    quote: str | None = None
    for ch in selector.strip():
        if quote:
            if ch == quote:
                quote = None
        elif ch in ('"', "'"):
            quote = ch
        elif ch in ("(", "["):
            depth += 1
            if depth == 1:
                out.append("_")
        elif ch in (")", "]"):
            depth -= 1
        elif depth == 0:
            out.append(ch)
    return "".join(out)


def _scope_start_selectors(prelude: str) -> list[str]:
    open_idx = prelude.find("(")
    if open_idx == -1:
        return []
    depth = 0
    for i in range(open_idx, len(prelude)):
        ch = prelude[i]
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                return _split_top(prelude[open_idx + 1 : i], ",")
    return []


def _has_arguments(selector: str) -> list[str]:
    args: list[str] = []
    at = selector.find(":has(")
    while at != -1:
        depth = 0
        end = at + 4
        while end < len(selector):
            ch = selector[end]
            if ch in ("(", "["):
                depth += 1
            elif ch in (")", "]"):
                depth -= 1
                if depth == 0:
                    break
            end += 1
        args.append(selector[at + 5 : end])
        at = selector.find(":has(", at + 5)
    return args


def _has_untyped_after_has(selector: str) -> bool:
    compounds = _split_top(selector, " >+~")
    if not compounds:
        return False
    subject = compounds[-1]
    before = compounds[:-1]
    if any(":has(" in c for c in before) and not _names_element(subject):
        return True
    if ":has(" in selector and _SHADOW_PSEUDO_RE.search(subject):
        return True
    for compound in compounds:
        for part in _simple_selectors(compound):
            if part.startswith((":is(", ":where(", ":not(")):
                inner = part[part.index("(") + 1 : -1]
                if any(_has_untyped_after_has(each) for each in _split_top(inner, ",")):
                    return True
    return False


def _has_any_before_subject(selector: str) -> bool:
    """Whether a `:has()` before the rule's subject looks for any element at all, as
    `.a:has(> .b > *) .c` does."""
    return any(
        _split_top(each, " >+~")[-1:] == ["*"]
        for compound in _split_top(selector, " >+~")[:-1]
        for arg in _has_arguments(compound)
        for each in _split_top(arg, ",")
    )


def _is_keyed_child_has(part: str) -> bool:
    """`body:has(> .keyed)` inspects only `<body>`'s direct children, `.lf-chrome` among
    them, without putting an attribute on `<body>` that forces Firefox to walk every
    descendant (#6245)."""
    args = _split_top(part[5:-1], ",")
    return bool(args) and all(
        arg.lstrip().startswith(">")
        and len(cs := _split_top(arg.lstrip()[1:], " >+~")) == 1
        and _is_rare_compound(cs[0])
        for arg in args
    )


def _compound_root_kind(compound: str) -> str | None:
    kind = None
    for part in _simple_selectors(compound.split("::", 1)[0]):
        if part in (":root", "html", ".lf-chrome"):
            return "wide"
        if part == "body":
            kind = "body"
        elif part.startswith((":is(", ":where(")):
            for branch in _pseudo_args(part):
                if branch:
                    sub = _compound_root_kind(branch[-1])
                    if sub == "wide":
                        return "wide"
                    kind = kind or sub
    return kind


def _compound_bad_root_has(compound: str, root_kind: str) -> bool:
    for part in _simple_selectors(compound.split("::", 1)[0]):
        if part.startswith(":has("):
            if root_kind == "wide" or not _is_keyed_child_has(part):
                return True
        elif part.startswith((":is(", ":where(", ":not(")):
            if any(
                branch and _compound_bad_root_has(branch[-1], root_kind)
                for branch in _pseudo_args(part)
            ):
                return True
    return False


def _has_on_root(selector: str) -> bool:
    for compound in _split_top(selector, " >+~"):
        if (rk := _compound_root_kind(compound)) and _compound_bad_root_has(
            compound, rk
        ):
            return True
        for part in _simple_selectors(compound):
            if part.startswith((":is(", ":where(", ":not(")):
                inner = part[part.index("(") + 1 : -1]
                if any(_has_on_root(each) for each in _split_top(inner, ",")):
                    return True
    return False


def _reads_focus(selector: str) -> bool:
    """Whether `selector` asks where focus is, outside an attribute's value."""
    return bool(_READS_FOCUS_RE.search(_ATTRIBUTE_OR_STRING_RE.sub("", selector)))


def _has_reads_focus_before_subject(selector: str) -> bool:
    """Whether a `:has()` that reads focus stands in a compound before the rule's
    subject, as `.a:has(:focus-visible) .b` does, rather than in the subject's own,
    including inside a selector list the subject takes, as
    `.x:is(.a:has(:focus-visible) .b)` does (`_has_anchors`)."""
    compounds = _split_top(selector, " >+~")
    return any(
        not subject and any(_reads_focus(arg) for arg in args)
        for i, compound in enumerate(compounds)
        for _, _, args, subject in _has_anchors(
            compound, subject=i == len(compounds) - 1
        )
    )


def _has_unguarded_child_has(selector: str) -> bool:
    compounds = _split_top(selector, " >+~")
    for compound in compounds[:-1]:
        if not _is_rare_compound(compound):
            seen_descendant = False
            for part in _simple_selectors(compound.split("::", 1)[0]):
                if not part.startswith(":has("):
                    continue
                args = _split_top(part[5:-1], ",")
                if (
                    any(a.lstrip().startswith(">") for a in args)
                    and not seen_descendant
                ):
                    return True
                if args and all(
                    not a.lstrip().startswith((">", "+", "~")) for a in args
                ):
                    seen_descendant = True
    for compound in compounds:
        for part in _simple_selectors(compound):
            if part.startswith((":is(", ":where(", ":not(")):
                inner = part[part.index("(") + 1 : -1]
                if any(
                    _has_unguarded_child_has(each) for each in _split_top(inner, ",")
                ):
                    return True
    return False


def _has_from_end_pseudo(compound: str) -> bool:
    for part in _simple_selectors(compound.split("::", 1)[0]):
        if part.startswith(":has("):
            continue
        if _FROM_END_PSEUDO_RE.match(part):
            return True
        if part.startswith((":is(", ":where(", ":not(")) and any(
            branch and _has_from_end_pseudo(branch[-1]) for branch in _pseudo_args(part)
        ):
            return True
    return False


def _is_filtered_ancestor_any(compound: str) -> bool:
    return _is_filtered_ancestor(compound) or any(
        part.startswith((":is(", ":where("))
        and (args := _pseudo_args(part))
        and all(any(_is_filtered_ancestor_any(c) for c in branch) for branch in args)
        for part in _simple_selectors(compound.split("::", 1)[0])
    )


def _unkeyed_highlight(selector: str) -> bool:
    compounds = _split_top(selector, " >+~")
    if not compounds or "::highlight(" not in compounds[-1]:
        return False
    return not _is_filtered_ancestor(compounds[-1]) and not any(
        _is_filtered_ancestor_any(c) for c in _ancestor_compounds(selector)
    )


def _focus_ancestor_type_subject(selector: str) -> bool:
    compounds = _split_top(selector, " >+~")
    return (
        len(compounds) >= 2
        and any(_reads_focus(c) for c in _ancestor_compounds(selector))
        and not _is_rare_compound(compounds[-1].split("::", 1)[0])
    )


def _unkeyed_from_end_position(selector: str) -> bool:
    compounds = _split_top(selector, " >+~")
    if not compounds or not _has_from_end_pseudo(compounds[-1]):
        return False
    return not _is_rare_compound(compounds[-1]) and not any(
        _is_filtered_ancestor_any(c) for c in _ancestor_compounds(selector)
    )


def _has_unkeyed_sibling_walk(selector: str) -> bool:
    for compound in _split_top(selector, " >+~"):
        for part in _simple_selectors(compound):
            if not part.startswith((":is(", ":where(", ":not(", ":has(")):
                continue
            args = _split_top(part[part.index("(") + 1 : -1], ",")
            if part.startswith(":has(") and not _is_rare_compound(compound):
                if any(each.startswith("~") for each in args):
                    return True
            for each in args:
                if _has_unkeyed_sibling_walk(re.sub(r"^[~+>\s]+", "", each)):
                    return True
    return False


def _compound_keys(compound: str) -> list[str]:
    head = compound.split("::", 1)[0]
    keys: list[str] = []
    for part in _simple_selectors(head):
        if re.match(r"^[A-Za-z.#[]", part) or part.startswith(":host"):
            keys.append(part)
        elif part.startswith((":is(", ":where(")):
            args = _pseudo_args(part)
            if len(args) == 1 and args[0] and _compound_keys(args[0][-1]):
                keys.append(part)
    return keys


def _is_listed_subject(compound: str) -> bool:
    if _compound_keys(compound):
        return False
    head = compound.split("::", 1)[0]
    for part in _simple_selectors(head):
        if not part.startswith((":is(", ":where(")):
            continue
        args = _pseudo_args(part)
        if len(args) > 1 and all(each and _compound_keys(each[-1]) for each in args):
            return True
        if len(args) == 1 and args[0] and _is_listed_subject(args[0][-1]):
            return True
    return False


def _ancestor_compounds(selector: str) -> list[str]:
    compounds = _split_top(selector, " >+~")
    joins = [m.group(1) or " " for m in _JOIN_RE.finditer(_strip_arguments(selector))]
    return [
        compounds[i]
        for i in range(len(compounds) - 1)
        if i < len(joins) and joins[i] not in ("+", "~")
    ]


def _is_filtered_ancestor(compound: str) -> bool:
    return any(p not in ("html", "body", "main") for p in _compound_keys(compound))


def _selector_list_argument(part: str) -> str | None:
    """The selector list a pseudo-class takes and matches its element against: an
    `:is()`, `:where()` or `:not()`'s argument, or what follows `of` in an
    `:nth-child()` or `:nth-last-child()`."""
    if re.match(r"^:(?:is|where|not)\(", part):
        return part[part.index("(") + 1 : -1]
    if re.match(r"^:nth-(?:last-)?child\(", part):
        of = re.search(r"\sof\s", part)
        return part[of.end() : -1] if of else None
    return None


def _has_anchors(
    compound: str, *, before: str = "", subject: bool, shown: str | None = None
) -> list[tuple[str, str, list[str], bool]]:
    shown = compound if shown is None else shown
    found: list[tuple[str, str, list[str], bool]] = []
    parts = _simple_selectors(compound.split("::", 1)[0])
    for i, part in enumerate(parts):
        head = before + "".join(parts[:i])
        if part.startswith(":has("):
            found.append((shown, head, _split_top(part[5:-1], ","), subject))
        elif inner := _selector_list_argument(part):
            for each in _split_top(inner, ","):
                inner_compounds = _split_top(each, " >+~")
                if not inner_compounds:
                    continue
                found.extend(
                    _has_anchors(
                        inner_compounds[-1], before=head, subject=subject, shown=shown
                    )
                )
                for other in inner_compounds[:-1]:
                    found.extend(_has_anchors(other, subject=False))
    return found


def _names_scope(selector: str) -> bool:
    stripped = re.sub(r"\[[^\]]*\]|\"[^\"]*\"|'[^']*'", "", selector)
    return bool(_SCOPE_RE.search(stripped))


def _unnamed_has_anchors(selector: str, scoped: bool) -> list[str]:
    compounds = _split_top(selector, " >+~")
    out: list[str] = []
    seen: set[str] = set()
    for i, compound in enumerate(compounds):
        is_subject = i == len(compounds) - 1
        for shown, head, args, subject in _has_anchors(compound, subject=is_subject):
            if _names_element(head.replace("&", ":scope")):
                continue
            bad = scoped or (
                subject
                and any(
                    any(
                        not _names_element(each)
                        for each in _split_top(re.sub(r"^[>+~\s]+", "", arg), " >+~")
                    )
                    for arg in args
                )
            )
            if bad and shown not in seen:
                seen.add(shown)
                out.append(shown)
    return out


def _is_no_hover_media(cond: str) -> bool:
    for branch in _split_top(cond, ","):
        if re.search(r"\bnot\s*\(\s*hover\s*:\s*hover\s*\)", branch):
            return True
        if "hover: none" in branch and not re.search(r"\bnot\b", branch):
            return True
    return False


def _collect_dimensions(tokens) -> list:
    out = []
    for tok in tokens:
        if tok.type == "dimension":
            out.append(tok)
        elif tok.type == "function":
            out.extend(_collect_dimensions(tok.arguments))
        elif hasattr(tok, "content") and isinstance(tok.content, list):
            out.extend(_collect_dimensions(tok.content))
    return out


def _check_query_block(
    tokens,
    kind: str,
    disallow_media_width: bool,
    sheet: str,
    findings: list[Finding],
) -> None:
    """Check one `()` query block in `@media` or `@container`."""
    meaningful = [t for t in tokens if t.type not in ("whitespace", "comment")]
    # Descend into nested `()` blocks (e.g. `((width >= 30rem) and (height >= 20rem))`).
    if any(t.type == "() block" for t in meaningful):
        for t in meaningful:
            if t.type == "() block":
                _check_query_block(
                    t.content, kind, disallow_media_width, sheet, findings
                )
        return
    # Identify a size feature (`min-width: 640px`, `width >= 40rem`, `30rem <= inline-size <= 60rem`).
    feature_tok = None
    is_colon = any(t.type == "literal" and t.value == ":" for t in meaningful)
    for t in meaningful:
        if t.type == "ident" and _SIZE_FEATURE_RE.match(t.lower_value):
            feature_tok = t
            break
    if feature_tok is None:
        return
    name = feature_tok.lower_value
    line = feature_tok.source_line
    # --- css-responsive-query ---
    # Responsive size queries (`@media` and `@container`) use font-relative `rem`/`em`
    # units and Media Queries Level 4 range syntax (`width >= 44rem`, `height >= 30rem`)
    # so breakpoints stay aligned under zoom and browser text-size settings and read in
    # one syntax across the codebase. With `disallow_media_width=True` (Layouts and
    # widget packages), viewport `@media` width/inline-size queries are also refused so
    # components and Layouts adapt to the container holding them rather than the window
    # (`browser/AGENTS.md`, `extending-leaf.md`). Viewport `height` / `block-size` stays
    # allowed because `inline-size` containers cannot answer height queries.
    if (
        disallow_media_width
        and kind in ("media", "import")
        and _INLINE_WIDTH_FEATURE_RE.match(name)
    ):
        findings.append(
            Finding(
                "css-responsive-query",
                values={
                    "sheet": sheet,
                    "line": line,
                    "kind": "media-width",
                    "at_rule": kind,
                    "feature": name,
                },
            )
        )
    if is_colon and _LEGACY_SIZE_FEATURE_RE.match(name):
        findings.append(
            Finding(
                "css-responsive-query",
                values={
                    "sheet": sheet,
                    "line": line,
                    "kind": "legacy-feature",
                    "at_rule": kind,
                    "feature": name,
                },
            )
        )
    for dim in _collect_dimensions(meaningful):
        if dim.lower_unit not in _ALLOWED_BREAKPOINT_UNITS:
            findings.append(
                Finding(
                    "css-responsive-query",
                    values={
                        "sheet": sheet,
                        "line": dim.source_line,
                        "kind": "unit",
                        "at_rule": kind,
                        "unit": f"{dim.representation}{dim.unit}",
                    },
                )
            )


def _check_query_prelude(
    prelude_tokens,
    kind: str,
    disallow_media_width: bool,
    sheet: str,
    findings: list[Finding],
) -> None:
    meaningful = [t for t in prelude_tokens if t.type not in ("whitespace", "comment")]
    for tok in meaningful:
        if tok.type == "() block":
            _check_query_block(tok.content, kind, disallow_media_width, sheet, findings)


@dataclass(frozen=True, slots=True)
class CssLintOptions:
    """Which canonical CSS rules apply to one stylesheet."""

    disallow_media_width: bool = False
    is_package: bool = False
    is_layouts_css: bool = False
    check_selector_subject_key: bool = False
    check_widget_shadow_scoped: bool = False
    only_rules: frozenset[str] | None = None
    motion_vars: frozenset[str] | None = None


def lint_css(
    css: str, sheet: str, options: CssLintOptions | None = None
) -> list[Finding]:
    """Run Leaf's canonical CSS rules on one stylesheet and return all findings."""
    opts = options or CssLintOptions()
    enabled = opts.only_rules

    def want(code: str) -> bool:
        return enabled is None or code in enabled

    findings: list[Finding] = []
    if want("css-hover-media"):
        seed = (
            opts.motion_vars if opts.motion_vars is not None else shipped_motion_vars()
        )
        motion_vars = motion_vars_from_css((css,), seed)
    else:
        motion_vars = frozenset()
    layout_re = layout_class_re()

    def add(code: str, line: int, **values) -> None:
        if want(code):
            findings.append(
                Finding(code, values={"sheet": sheet, "line": line, **values})
            )

    def check_selector_text(
        selectors: list[str],
        line: int,
        *,
        in_scope: bool,
        scopes: tuple[str, ...],
    ) -> None:
        if want("css-layout-isolation"):
            for sel in selectors:
                if not opts.is_layouts_css and layout_re.search(sel):
                    add(
                        "css-layout-isolation",
                        line,
                        kind="layout-class",
                        subject=sel,
                    )
                if opts.is_package and _HOST_CONTEXT_RE.search(sel):
                    add(
                        "css-layout-isolation",
                        line,
                        kind="host-context",
                        subject=sel,
                    )

        # --- css-has-typed-subject ---
        # A `:has()` before a rule's subject requires a subject that names an element: a
        # type, class, id or attribute. In Chromium, one rule anywhere whose `:has()`
        # leads on to a subject naming none, as `.a:has(> b) > :not(c)`, `.a:has(> b) > *`
        # and `.a:has(> b) :first-child` do, makes every write to an attribute another
        # `:has()` reads restyle everything under the element whose `:has()` the write may
        # change, whether or not the rule matched anything there. A pointer's hover and a
        # margin row's selection are such writes. A pseudo-element Chromium draws in the
        # element's own shadow tree, such as `::details-content`, `::placeholder` or
        # `::file-selector-button`, names no element either; `::before`, `::after` and
        # `::marker` stand for their element. A `:has()` on the chrome root, `body`, or
        # `html` (other than a direct-child `body:has(> .keyed)`, which inspects only
        # the body's direct children without adding a body attribute, #6245) is
        # re-evaluated on writes below it whatever the subject (`root-has`).
        #
        # An `@scope` root is held to the same: `@scope (:has(> lf-toc))`, even under a
        # container query few pages meet, can make each style recalc in a Tab restyle the
        # whole page. A root names its element by a class, id
        # or attribute, not by a type alone: Chromium tests the root's `:has()` on every
        # element of that type, so with `@scope (div:has(> lf-toc))` adding or removing a
        # node inside any `div` can restyle the page. A root reaches only its subtree,
        # never its later siblings.
        #
        # A `:has()` before a rule's subject may not look for `*` either, as
        # `.file:has(> .bar > *) .meta` does: in Firefox each element that joins or leaves
        # the box then walks all of it for the subject.
        if want("css-has-typed-subject"):
            for sel in selectors:
                if _has_untyped_after_has(sel):
                    add(
                        "css-has-typed-subject",
                        line,
                        kind="after-has",
                        selector=sel,
                    )
                if _has_any_before_subject(sel):
                    add(
                        "css-has-typed-subject",
                        line,
                        kind="any-argument",
                        selector=sel,
                    )
                if _has_on_root(sel):
                    add(
                        "css-has-typed-subject",
                        line,
                        kind="root-has",
                        selector=sel,
                    )
                if _has_unguarded_child_has(sel):
                    add(
                        "css-has-typed-subject",
                        line,
                        kind="unguarded-child-has",
                        selector=sel,
                    )

        # --- css-highlight-keyed ---
        # A `::highlight()` rule naming no element (or only `:root`/`html`/`body`/`main`)
        # forces the engine to match the highlight pseudo against every element in the
        # document. Key the subject (e.g. `[data-lf-marked-words]::highlight(...)`) or
        # scope it under a filtered ancestor (`browser/runtime/marks.css`).
        if want("css-highlight-keyed"):
            for sel in selectors:
                if _unkeyed_highlight(sel):
                    add("css-highlight-keyed", line, selector=sel)

        # --- css-focus-ancestor-type ---
        # Reading a focus state in an ancestor compound before a type-only
        # subject (`td`, `a`, `small`, `*`) makes Chromium restyle every matching element
        # under the changed ancestor whenever focus moves. Key the subject by class, id,
        # attribute, or custom tag instead.
        if want("css-focus-ancestor-type"):
            for sel in selectors:
                if _focus_ancestor_type_subject(sel):
                    add("css-focus-ancestor-type", line, selector=sel)

        # --- css-from-end-position ---
        # A from-end positional pseudo (`:nth-last-child()`, `:nth-last-of-type()`,
        # `:last-of-type`) on an unkeyed subject without a filtered ancestor forces style
        # invalidation to count siblings from the end of every container as children
        # arrive or leave (`browser/styles/components/rendered.css`).
        if want("css-from-end-position"):
            for sel in selectors:
                if _unkeyed_from_end_position(sel):
                    add("css-from-end-position", line, selector=sel)

        # --- css-no-has-focus ---
        # A `:has()` reads where focus is, by `:focus`, `:focus-visible` or
        # `:focus-within`, only in the rule's subject compound, with nothing after it, as
        # a ring frame reads its scroller's keyboard focus with
        # `.frame:has(> .body:focus-visible)::after`. A focus move restyles what lies
        # under each element whose `:has()` it may change. In the subject's own
        # compound that element is the subject, which the rule styles alone, so the
        # move restyles the subject and its pseudo-elements, as an attribute written on
        # the subject would. On 13 Dec 2026, in Chromium, a Tab into or out of a framed
        # scroller restyled 4 and 3 elements with a child or a descendant argument, as
        # with a mark the runtime wrote, on a page of one frame over 3,000 rows and on
        # one of 200 frames of 20 focusable rows each, a move between rows the argument
        # doesn't name restyling nothing more; Firefox exposes no such count. The counts
        # miss two costs. A property the rule sets that inherits, such as
        # `--lf-msg-offered`, restyles everything under the subject when the match flips,
        # as a mark would. And when focus moves inside a box that hosts other `:has()`
        # rules, Chromium checks those rules again and restyles what they style: a Tab
        # between the picks of an `lf-options` restyled 68 elements a move, against
        # 22 with the marks and 4 with no `:has()` reading focus inside the group.
        #
        # Before the subject, as `.a:has(:focus-visible) .b`, a `:has()` reading focus
        # makes each focus move restyle what lies under `.a`, and the whole page
        # wherever any rule, an author's included, puts a `:has()` before a subject
        # naming no element (`css-has-typed-subject`); and so does one in an `@scope`
        # start. Both stay refused.
        #
        # A rule for focus anywhere in a box reads `:focus-within` in the box's own
        # compound.
        #
        # Reading focus in a compound before the subject has a cost of its own,
        # which no rule here checks. Chromium answers a change to a state that a compound
        # before the subject reads by restyling every element under the changed one that
        # the subject could match, whether or not the rule matches there.
        # `:focus-within` matches every ancestor of the focused element, `main` and
        # `body` included, so a subject naming only a type, as `td` or `a` does, restyles every cell or
        # link on the page as focus enters `main`. What the box holds names a class only
        # it carries (`packages/default/styles/toc.css`, the map's words), or asks the
        # box for a property the box sets by a style query on a container the box names
        # (`browser/styles/components/prose-face.css`, the sticky row names). The query
        # leaves what the box holds alone only while no style under the container depends
        # on it; once one does, Chromium restyles everything under the container when the
        # property changes. An inherited property restyles everything the box holds when
        # it changes, and so does an explicit `inherit` on each element between the box
        # and its readers.
        if want("css-no-has-focus"):
            for sel in selectors:
                if _has_reads_focus_before_subject(sel):
                    add("css-no-has-focus", line, selector=sel)

        # --- css-has-sibling-subject ---
        # A `:has()` that reads its element's later siblings, as `:has(~ b)` does, names
        # that element by a class, id or attribute, a custom element's tag, `html` or
        # `body`, or reaches it through a `:where()` whose ancestor does, as
        # `aside:where(.panel > *)` does. Chromium flags every later sibling of
        # each element it asks such a `:has()` of, and on each write to an attribute some
        # `:has()` reads walks back from a flagged element through every earlier sibling
        # and restyles each one some `:has()` names as its subject. Asked of every child
        # of `main`, as `:where(main > *):has(~ [data-lf-views])` would ask it,
        # it makes each focus move restyle every block before the focused one; a style
        # query on `main` answers the same question for far less.
        if want("css-has-sibling-subject"):
            for sel in selectors:
                if _has_unkeyed_sibling_walk(sel):
                    add("css-has-sibling-subject", line, selector=sel)

        # --- css-has-named-anchor ---
        # When a DOM write may have changed what a `:has()` answers, Firefox restyles each
        # element round the write that it has asked the `:has()` of (its anchors), and
        # what the rule's selector reaches from them, without asking the `:has()` again.
        # Two forms make nearly every element an anchor, so that each write, such as a
        # line a widget draws, restyles boxes the rule never styles, on every page that
        # loads the sheet:
        # - Inside `@scope`, a compound that asks `:has()` without naming its element by a
        #   type, class, id or attribute before the `:has()`. Firefox treats `:scope`,
        #   written or implied, as matching any element while it checks whether two
        #   elements may share a style and while it works out what a write changed. A name
        #   written after the `:has()` comes too late, since Firefox tests a compound's
        #   parts in order.
        # - A subject that asks `:has()` without naming its element, where a compound of
        #   the `:has()` names no element, as `:not(…)` or `*` alone doesn't. Firefox
        #   tests a subject against every element the rule's ancestors admit, and such a
        #   compound lets any written element be one the `:has()` reads. Where the `:has()`
        #   names an element in every compound, most writes can't change its answer (one
        #   inserted between two siblings it names still can), so an unnamed subject asking
        #   it restyles far less, and this rule leaves it alone.
        # Name the element at no weight where the rule's weight matters, as
        # `:scope:where(lf-options):has(…)` does, or have the element's owner paint the
        # fact on it, as the runtime paints which of a box's children are panes
        # (`data-lf-panes`, `browser/runtime/readings/declared-marks.ts`).
        if want("css-has-named-anchor"):
            for sel in selectors:
                scoped = in_scope or _names_scope(sel)
                for anchor in _unnamed_has_anchors(sel, scoped):
                    add("css-has-named-anchor", line, anchor=anchor, scoped=scoped)

        # --- css-selector-subject-key ---
        # A rule should cost only the elements it could style. Chromium files each rule
        # under one id, class, attribute or type its subject names, and skips a rule at
        # once for an element whose ancestors lack the key an ancestor compound names; a
        # rule filed under none it matches against every element it restyles. A key counts
        # alone, in an `:is()` or `:where()` of one selector, or in a nested rule's `&`
        # when the rule it stands in has one selector. A list names none, so `:is(.a, .b)`,
        # `:where(p, li)` and `&::after` under two selectors each cost every element a
        # match, where Firefox, which files a list under each member, pays nothing for
        # them. Write each member as a selector of its own, as `.a, .b`. Where a lighter
        # member must keep the list's weight, name the key at no weight before the list,
        # as `:where(.a):is(.a, .b[x])`, and in a nested rule under a list name one, as
        # `&:where(.a)::after`. Or give the rule an ancestor that names one, as
        # `:where(svg) :where(:not(foreignObject *))` does; `html`, `body` and `main`
        # stand over every element, so they filter nothing. A subject that can name no
        # key, such as `*` or a frame's edge trims (`browser/styles/components/rendered.css`),
        # has no list to split, so this rule leaves it alone; write one only for what
        # every element needs.
        #
        # The ancestor filter is a Bloom filter, so an ancestor's key passes over a rule
        # only where its hash misses the bits the element's ancestors set:
        # `[data-lf-turn="user"]` alone can match those bits on every row of a page, where
        # naming `.lf-margin-face` beside it lets the filter reject the rule. Chromium's
        # selector stats, not this rule, measure what a rule costs.
        #
        # A subject a general sibling combinator (`~`) leads to names an ancestor key too,
        # or every element its key matches reads back over all its earlier siblings, which
        # costs a code block's thousands of token or line spans the square of their count.
        if opts.check_selector_subject_key and want("css-selector-subject-key"):
            for sel in selectors:
                compounds = _split_top(sel, " >+~")
                if not compounds:
                    continue
                subject = compounds[-1]
                has_filtered = any(
                    _is_filtered_ancestor(c) for c in _ancestor_compounds(sel)
                )
                if _is_listed_subject(subject) and not has_filtered:
                    add(
                        "css-selector-subject-key",
                        line,
                        kind="listed-subject",
                        selector=sel,
                    )
                joins = [
                    m.group(1) or " " for m in _JOIN_RE.finditer(_strip_arguments(sel))
                ]
                if joins and joins[-1] == "~" and not has_filtered:
                    add(
                        "css-selector-subject-key",
                        line,
                        kind="sibling-unfiltered",
                        selector=sel,
                    )

        # --- css-no-defined-pseudo ---
        # Single-tree Effect UI renders widgets through `Seat` rather than registering
        # custom elements on Leaf pages, so `:defined` never matches a Leaf widget and
        # `:not(:defined)` would stay matched forever. Use `[data-lf-rendered]` instead.
        if want("css-no-defined-pseudo"):
            for sel in selectors:
                if _DEFINED_PSEUDO_RE.search(sel):
                    add("css-no-defined-pseudo", line, selector=sel)

        # --- css-widget-shadow-scoped ---
        # `widget-shadow.css` is also loaded into the document layer, so every rule (or
        # an enclosing `@scope`) must name an `lf-` element/class or `:host`.
        if opts.check_widget_shadow_scoped and want("css-widget-shadow-scoped"):
            if not any(_NAMED_WIDGET_RE.search(s) for s in scopes):
                for sel in selectors:
                    if not _NAMED_WIDGET_RE.search(sel):
                        add("css-widget-shadow-scoped", line, selector=sel)

    def check_declarations(
        decls: list,
        selectors: list[str],
        media: tuple[str, ...],
    ) -> None:
        if not decls:
            return
        # --- css-hover-media ---
        # A tint, wash or ink that a rule draws under `:hover` stands under
        # `@media (hover: hover)`: a finger leaves the control it tapped matching `:hover`
        # until its next tap elsewhere, so an unguarded tint stays on the tapped control
        # and reads as a state. A rule that pairs `:hover` with another state, such as
        # `:focus-visible`, splits its hover half out. A reveal (opacity, pointer events), a
        # raise (z-index) and a rule that takes a paint away (`none`, `transparent`) are
        # no tint, since a tap that leaves them standing shows nothing false.
        #
        # A transition or animation under `:hover` takes the same guard, and so does a
        # custom property that a `transition*` or `animation*` value reads, such as
        # `--lf-msg-control-fade`. On touch, a tapped control keeps matching `:hover`, so
        # its transition stays on, and an element that mounts or unhides fades in again
        # from its `@starting-style`. For the same reason, no transition or animation
        # stands under `@media (hover: none)` or `not (hover: hover)`, where touch shows
        # reveal controls at once.
        if want("css-hover-media"):
            has_hover = any(":hover" in s for s in selectors)
            guarded = any("hover: hover" in m and "not" not in m for m in media)
            no_hover = any(_is_no_hover_media(m) for m in media)
            unguarded_hover = has_hover and not guarded
            if unguarded_hover or no_hover:
                for decl in decls:
                    raw_prop = decl.name
                    prop = decl.lower_name
                    val = _serialize(decl.value)
                    if (
                        unguarded_hover
                        and _HOVER_PAINT_RE.match(prop)
                        and val not in ("none", "transparent")
                    ):
                        add(
                            "css-hover-media",
                            decl.source_line,
                            kind="hover-paint",
                            property=prop,
                            value=val,
                        )
                        continue
                    is_motion = prop in MOTION_PROPERTIES or (
                        raw_prop.startswith("--") and raw_prop in motion_vars
                    )
                    if not is_motion or _SUPPRESSED_MOTION_RE.match(val):
                        continue
                    add(
                        "css-hover-media",
                        decl.source_line,
                        kind="no-hover-motion" if no_hover else "hover-motion",
                        property=raw_prop,
                        value=val,
                    )

        # 2. Per-declaration checks
        for decl in decls:
            prop = decl.lower_name
            if prop == "z-index" and want("css-page-layer-z-index"):
                meaningful = [
                    t for t in decl.value if t.type not in ("whitespace", "comment")
                ]
                if len(meaningful) == 1 and meaningful[0].type == "number":
                    n = meaningful[0].value
                    if not (-1 <= n <= 5):
                        add(
                            "css-page-layer-z-index",
                            decl.source_line,
                            value=meaningful[0].representation,
                        )
            if opts.is_layouts_css and want("css-layout-isolation"):
                if prop.startswith("font") or prop in ("letter-spacing", "line-height"):
                    add(
                        "css-layout-isolation",
                        decl.source_line,
                        kind="layout-typography",
                        subject=prop,
                    )

    def walk(
        nodes,
        *,
        selectors: list[str],
        media: tuple[str, ...],
        scopes: tuple[str, ...],
        in_scope: bool,
    ) -> None:
        decls = []
        nested_rules = []
        for node in nodes:
            if node.type == "declaration":
                decls.append(node)
            elif node.type in ("qualified-rule", "at-rule"):
                nested_rules.append(node)

        check_declarations(decls, selectors, media)

        for node in nested_rules:
            if node.type == "qualified-rule":
                prelude = _serialize(node.prelude)
                expanded = _expand_selectors(prelude, selectors)
                check_selector_text(
                    expanded,
                    node.source_line,
                    in_scope=in_scope,
                    scopes=scopes,
                )
                if node.content is not None:
                    walk(
                        css_block(node.content),
                        selectors=expanded,
                        media=media,
                        scopes=scopes,
                        in_scope=in_scope,
                    )
            elif node.type == "at-rule":
                kw = node.lower_at_keyword
                if kw == "keyframes" or kw.endswith("-keyframes"):
                    continue
                next_media = media
                next_scopes = scopes
                next_in_scope = in_scope
                if kw == "media":
                    if want("css-responsive-query"):
                        _check_query_prelude(
                            node.prelude,
                            "media",
                            opts.disallow_media_width,
                            sheet,
                            findings,
                        )
                    next_media = (*media, _serialize(node.prelude))
                elif kw == "import":
                    if want("css-responsive-query"):
                        _check_query_prelude(
                            node.prelude,
                            "import",
                            opts.disallow_media_width,
                            sheet,
                            findings,
                        )
                elif kw == "container":
                    if want("css-responsive-query"):
                        _check_query_prelude(
                            node.prelude,
                            "container",
                            opts.disallow_media_width,
                            sheet,
                            findings,
                        )
                elif kw == "scope":
                    prelude = _serialize(node.prelude)
                    next_scopes = (*scopes, prelude)
                    next_in_scope = True
                    if want("css-layout-isolation") and not opts.is_layouts_css:
                        if layout_re.search(prelude):
                            add(
                                "css-layout-isolation",
                                node.source_line,
                                kind="layout-class",
                                subject=prelude,
                            )
                    if want("css-has-typed-subject"):
                        for sel in _scope_start_selectors(prelude):
                            compounds = _split_top(sel, " >+~")
                            if not compounds:
                                continue
                            subject = compounds[-1]
                            before = compounds[:-1]
                            if _only_has(subject) and not any(
                                _names_element(c) for c in before
                            ):
                                add(
                                    "css-has-typed-subject",
                                    node.source_line,
                                    kind="scope-bare-has",
                                    selector=sel,
                                )
                            elif any(
                                ":has(" in c and not _is_keyed_compound(c)
                                for c in compounds
                            ):
                                add(
                                    "css-has-typed-subject",
                                    node.source_line,
                                    kind="scope-unkeyed-has",
                                    selector=sel,
                                )
                            if _has_on_root(sel):
                                add(
                                    "css-has-typed-subject",
                                    node.source_line,
                                    kind="root-has",
                                    selector=sel,
                                )
                    if want("css-no-has-focus"):
                        for sel in _scope_start_selectors(prelude):
                            if any(_reads_focus(arg) for arg in _has_arguments(sel)):
                                add(
                                    "css-no-has-focus",
                                    node.source_line,
                                    selector=sel,
                                )
                    if want("css-no-defined-pseudo"):
                        if _DEFINED_PSEUDO_RE.search(prelude):
                            add(
                                "css-no-defined-pseudo",
                                node.source_line,
                                selector=prelude,
                            )
                if node.content is not None:
                    walk(
                        css_block(node.content),
                        selectors=selectors,
                        media=next_media,
                        scopes=next_scopes,
                        in_scope=next_in_scope,
                    )

    walk(css_stylesheet(css), selectors=[], media=(), scopes=(), in_scope=False)
    return findings
