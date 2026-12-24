"""Canonical CSS convention and selector-cost linter shared by `leaf package check`
and repository checks (`leaf-dev lint`).

Every package, bundled or an author's, passes this one implementation, and so do
`browser/`, `docs/` and `examples/` where a rule applies. One walk of a sheet's parsed
rules asks each rule its question. A rule about selectors reads the selector's tree
(`selector_tree`), and one about `:has()` reads where each stands (`_has_uses`).
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable, Iterator, Sequence
from dataclasses import dataclass
from functools import cache
from itertools import pairwise
from typing import NamedTuple

import tinycss2

from leaf.base.findings import Finding
from leaf.base.schema import ASSETS
from leaf.source.styles import css_block, css_declarations, css_stylesheet, css_tokens

_MOTION_PROPERTY = re.compile(
    r"animation(-(delay|duration|name|timing-function))?"
    r"|transition(-(delay|duration|property|timing-function))?"
)
_NO_MOTION = re.compile(r"(none|0(m?s)?)(\s*,\s*(none|0(m?s)?))*", re.IGNORECASE)
_HOVER_PAINT = re.compile(
    r"color|background(-color|-image)?|border(-[a-z-]+)?-color|border"
    r"|box-shadow|outline(-color)?|text-decoration(-color)?|filter|fill|stroke"
)
_NO_HOVER = re.compile(
    r"\bnot\s*\(\s*hover\s*:\s*hover\s*\)|^(?!.*\bnot\b).*hover: none"
)
_SIZE_FEATURE = re.compile(r"((?:min|max)-)?(width|height|inline-size|block-size)")
_TYPOGRAPHY = re.compile(r"font|(letter-spacing|line-height)$")
_SHADOW_PSEUDO = re.compile(r"::(details-content|placeholder|file-selector-button)\b")
_FROM_END = re.compile(r":(nth-last-child|nth-last-of-type|last-of-type)\b")
_DEFINED = re.compile(r"(?<!:):defined\b", re.IGNORECASE)
_WS_RE = re.compile(r"\s+")
_NAMED_WIDGET = re.compile(r"(?<![\w-])lf-|:host\b")


# --- Selectors ---


class Part(NamedTuple):
    """One simple selector as written. `pseudo` names a pseudo-class or pseudo-element,
    and `lists` holds the selectors one takes, those after `of` in `:nth-child()`."""

    text: str
    pseudo: str = ""
    lists: tuple[Selector, ...] = ()


class Compound(NamedTuple):
    """The simple selectors one element matches, and the combinator before them, empty
    where the selector writes none."""

    join: str
    parts: tuple[Part, ...]


type Selector = tuple[Compound, ...]

_MATCHES = ("is", "where")
_TAKES_SELECTORS = (
    *_MATCHES,
    "not",
    "nth-child",
    "nth-last-child",
    "has",
    "host",
    "host-context",
    "slotted",
)


def _split(tokens, separator: str) -> list[list]:
    groups: list[list] = [[]]
    for token in tokens:
        if token == separator:
            groups.append([])
        else:
            groups[-1].append(token)
    return groups


def _selectors(tokens) -> tuple[Selector, ...]:
    return tuple(filter(None, map(_selector, _split(tokens, ","))))


def _selector(tokens) -> Selector:
    compounds: list[Compound] = []
    join = ""
    parts: list[Part] = []

    def close(combinator: str) -> str:
        if parts:
            compounds.append(Compound(join, tuple(parts)))
            parts.clear()
            return combinator
        return combinator if combinator != " " else join

    stream = iter(tokens)
    for token in stream:
        if token.type == "whitespace":
            join = close(" ")
        elif token.type == "literal" and token.value in (">", "+", "~"):
            join = close(token.value)
        elif token.type not in ("comment", "error"):
            written = [token]
            while written[-1] in (".", ":") and (named := next(stream, None)):
                written.append(named)
            parts.append(_part(written))
    close("")
    return tuple(compounds)


def _part(written: list) -> Part:
    text, named = tinycss2.serialize(written), written[-1]
    if written[0] != ":":
        return Part(text)
    if named.type != "function":
        return Part(text, getattr(named, "lower_value", ""))
    pseudo, taken = named.lower_name, named.arguments
    if pseudo not in _TAKES_SELECTORS:
        return Part(text, pseudo)
    if pseudo.startswith("nth-"):
        names = [token.type == "ident" and token.lower_value for token in taken]
        taken = taken[names.index("of") + 1 :] if "of" in names else []
    return Part(text, pseudo, _selectors(taken))


def selector_tree(text: str) -> Selector:
    """The compounds of one selector, in order."""
    return _selector(tinycss2.parse_component_value_list(text))


def _expanded(prelude, parents: Sequence[str]) -> list[str]:
    """Each selector a rule's prelude lists, a nested rule's written out in full."""
    written = [text for each in _split(prelude, ",") if (text := _serialize(each))]
    if not parents:
        return written
    alone = len(parents) == 1 and len(selector_tree(parents[0])) == 1
    outer = parents[0] if alone else f":is({', '.join(parents)})"
    return [
        one.replace("&", outer) if "&" in one else f"{outer} {one}" for one in written
    ]


def _every(parts: Iterable[Part]) -> Iterator[Part]:
    """Each simple selector among `parts`, at any depth of the lists they take."""
    for part in parts:
        yield part
        for selector in part.lists:
            for compound in selector:
                yield from _every(compound.parts)


def _names(
    parts: Iterable[Part],
    test: Callable[[Part], bool],
    *,
    lists: bool = True,
    anywhere: bool = False,
) -> bool:
    """Whether `parts` name their element by what `test` accepts, themselves or in each
    selector an `:is()` or `:where()` takes: in its subject, or with `anywhere` in any
    compound. Without `lists`, one that takes several selectors names nothing."""

    def named(selector: Selector) -> bool:
        return any(
            _names(compound.parts, test, lists=lists, anywhere=anywhere)
            for compound in (selector if anywhere else selector[-1:])
        )

    return any(
        test(part)
        or (
            part.pseudo in _MATCHES
            and (len(part.lists) == 1 or (lists and bool(part.lists)))
            and all(map(named, part.lists))
        )
        for part in parts
    )


def _element(part: Part) -> bool:
    return part.text[0] not in "*&:"


def _key(part: Part) -> bool:
    return part.text[0] in ".#["


def _rare(part: Part) -> bool:
    return (
        _key(part)
        or part.text in ("html", "body", ":root")
        or (_element(part) and "-" in part.text)
    )


def _filed(part: Part) -> bool:
    return _element(part) or part.pseudo.startswith("host")


def _filters(part: Part) -> bool:
    return _filed(part) and part.text not in ("html", "body", "main")


def _listed(parts: tuple[Part, ...]) -> bool:
    """Whether only a list of several selectors files a rule under what `parts` name."""
    return not _names(parts, _filed, lists=False) and any(
        part.pseudo in _MATCHES
        and part.lists
        and (
            _listed(part.lists[0][-1].parts)
            if len(part.lists) == 1
            else all(_names(each[-1].parts, _filed, lists=False) for each in part.lists)
        )
        for part in parts
    )


def _reads_focus(parts: Iterable[Part]) -> bool:
    return any(part.pseudo.startswith("focus") for part in _every(parts))


class HasUse(NamedTuple):
    """One `:has()` of a selector, wherever an `:is()`, `:where()`, `:not()` or
    `:nth-child()` puts it: what its element is asked before it (`head`) and in all
    (`parts`), the text of the compound holding it (`shown`), and the subjects the
    selector leads on to from there (`after`), none where it stands in the rule's
    subject."""

    head: tuple[Part, ...]
    parts: tuple[Part, ...]
    has: Part
    shown: str
    after: tuple[Compound, ...]


def _has_uses(
    selector: Selector,
    head: tuple[Part, ...] = (),
    others: tuple[Part, ...] = (),
    after: tuple[Compound, ...] = (),
    shown: str = "",
) -> Iterator[HasUse]:
    """Each `:has()` in `selector`. For one a list takes, `head` and `others` hold what
    its subject is asked before the list and beside it."""
    for compound in selector:
        subject = compound is selector[-1]
        before = head if subject else ()
        beside = others if subject else ()
        then = after if subject else (*after, selector[-1])
        written = "".join(part.text for part in compound.parts)
        text = (shown if subject else "") or written
        for at, part in enumerate(compound.parts):
            asked = (*before, *compound.parts[:at])
            if part.pseudo == "has":
                yield HasUse(asked, (*beside, *compound.parts), part, text, then)
                continue
            rest = (*beside, *compound.parts[:at], *compound.parts[at + 1 :])
            for inner in part.lists:
                yield from _has_uses(inner, asked, rest, then, text)


# --- Selector rules ---


def _selector_faults(
    selector: Selector, scoped: bool, keyed: bool
) -> Iterator[tuple[str, dict]]:
    """The code and values of each selector-cost rule one selector breaks. `scoped` says
    whether it stands in an `@scope`, and `keyed` whether its sheet is held to
    `css-selector-subject-key`."""
    if not selector:
        return
    uses = list(_has_uses(selector))
    subject = selector[-1].parts
    ancestors = [
        each.parts for each, then in pairwise(selector) if then.join not in ("+", "~")
    ]
    filtered = any(_names(each, _filters, anywhere=True) for each in ancestors)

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
    if any(not _names(then.parts, _element) for use in uses for then in use.after) or (
        uses and any(_SHADOW_PSEUDO.match(part.text) for part in subject)
    ):
        yield "css-has-typed-subject", {"kind": "after-has"}
    if any(
        use.after and any(asked[-1].parts == (Part("*"),) for asked in use.has.lists)
        for use in uses
    ):
        yield "css-has-typed-subject", {"kind": "any-argument"}
    if any(map(_has_on_root, uses)):
        yield "css-has-typed-subject", {"kind": "root-has"}
    if any(map(_unguarded_child_has, uses)):
        yield "css-has-typed-subject", {"kind": "unguarded-child-has"}

    # --- css-highlight-keyed ---
    # A `::highlight()` rule naming no element (or only `:root`/`html`/`body`/`main`)
    # forces the engine to match the highlight pseudo against every element in the
    # document. Key the subject (e.g. `[data-lf-marked-words]::highlight(...)`) or
    # scope it under a filtered ancestor (`browser/runtime/marks.css`).
    if (
        any(part.pseudo == "highlight" for part in subject)
        and not filtered
        and not _names(subject, _filters, lists=False)
    ):
        yield "css-highlight-keyed", {}

    # --- css-focus-ancestor-type ---
    # Reading a focus state in an ancestor compound before a type-only
    # subject (`td`, `a`, `small`, `*`) makes Chromium restyle every matching element
    # under the changed ancestor whenever focus moves. Key the subject by class, id,
    # attribute, or custom tag instead.
    if any(map(_reads_focus, ancestors)) and not _names(subject, _rare, anywhere=True):
        yield "css-focus-ancestor-type", {}

    # --- css-from-end-position ---
    # A from-end positional pseudo (`:nth-last-child()`, `:nth-last-of-type()`,
    # `:last-of-type`) on an unkeyed subject without a filtered ancestor forces style
    # invalidation to count siblings from the end of every container as children
    # arrive or leave (`browser/styles/components/rendered.css`).
    if (
        any(_FROM_END.match(part.text) for part in _own(subject, (*_MATCHES, "not")))
        and not filtered
        and not _names(subject, _rare, anywhere=True)
    ):
        yield "css-from-end-position", {}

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
    if any(use.after and _reads_focus([use.has]) for use in uses):
        yield "css-no-has-focus", {}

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
    if any(
        any(asked[0].join == "~" for asked in use.has.lists)
        and not _names(use.parts, _rare, anywhere=True)
        for use in uses
    ):
        yield "css-has-sibling-subject", {}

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
    scoped = scoped or any(
        part.pseudo == "scope" for each in selector for part in _every(each.parts)
    )
    for anchor in dict.fromkeys(
        use.shown
        for use in uses
        if not _names(use.head, _element)
        and (
            scoped
            or (
                not use.after
                and any(
                    not _names(each.parts, _element)
                    for asked in use.has.lists
                    for each in asked
                )
            )
        )
    ):
        yield "css-has-named-anchor", {"anchor": anchor, "scoped": scoped}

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
    if keyed and not any(
        _names(each, _filters, lists=False, anywhere=True) for each in ancestors
    ):
        if _listed(subject):
            yield "css-selector-subject-key", {"kind": "listed-subject"}
        if selector[-1].join == "~":
            yield "css-selector-subject-key", {"kind": "sibling-unfiltered"}


def _own(parts: Iterable[Part], through: tuple[str, ...]) -> Iterator[Part]:
    """Each simple selector that tests the element itself, written on it or in a list
    that one of the pseudo-classes `through` takes."""
    for part in parts:
        yield part
        if part.pseudo in through:
            for selector in part.lists:
                yield from _own(selector[-1].parts, through)


def _has_on_root(use: HasUse) -> bool:
    # `body:has(> .keyed)` inspects only `<body>`'s direct children, `.lf-chrome` among
    # them, without putting an attribute on `<body>` that forces Firefox to walk every
    # descendant (#6245).
    names = {part.text for part in _own(use.parts, _MATCHES)}
    return bool(names & {":root", "html", ".lf-chrome"}) or (
        "body" in names
        and not all(
            len(asked) == 1
            and asked[0].join == ">"
            and _names(asked[0].parts, _rare, anywhere=True)
            for asked in use.has.lists
        )
    )


def _unguarded_child_has(use: HasUse) -> bool:
    return (
        bool(use.after)
        and any(asked[0].join == ">" for asked in use.has.lists)
        and not _names(use.parts, _rare, anywhere=True)
        and not any(
            part.pseudo == "has" and not any(asked[0].join for asked in part.lists)
            for part in use.head
        )
    )


def _scope_faults(start: Selector) -> Iterator[tuple[str, dict]]:
    """What `_selector_faults` says of a selector, for one an `@scope` starts at."""
    uses = list(_has_uses(start))
    if any(not _names(use.parts, _key) for use in uses):
        yield "css-has-typed-subject", {"kind": "scope-unkeyed-has"}
    if any(map(_has_on_root, uses)):
        yield "css-has-typed-subject", {"kind": "root-has"}
    if any(_reads_focus([use.has]) for use in uses):
        yield "css-no-has-focus", {}


# --- Declarations and queries ---


def _serialize(tokens) -> str:
    return _WS_RE.sub(" ", tinycss2.serialize(tokens)).strip()


def _is_motion(declaration, motion_vars: Iterable[str]) -> bool:
    return bool(
        _MOTION_PROPERTY.fullmatch(declaration.lower_name)
        or declaration.name in motion_vars
    )


def motion_vars_from_css(
    texts: Iterable[str], seed: frozenset[str] = frozenset()
) -> frozenset[str]:
    """Custom properties consumed transitively by any CSS motion property."""
    readers = [
        (declaration, reads)
        for text in texts
        for declaration in css_declarations(css_stylesheet(text))
        if (
            reads := {
                next((arg.value for arg in token.arguments if arg.type == "ident"), "")
                for token in css_tokens(declaration.value)
                if token.type == "function" and token.lower_name == "var"
            }
        )
    ]
    found = set(seed)
    size = -1
    while size != len(found):
        size = len(found)
        for declaration, reads in readers:
            if _is_motion(declaration, found):
                found |= reads
    return frozenset(found)


@cache
def shipped_motion_vars() -> frozenset[str]:
    """Motion custom properties declared or consumed by Leaf's shipped browser sheets."""
    return motion_vars_from_css(
        path.read_text(encoding="utf-8", errors="replace")
        for path in sorted(ASSETS.rglob("*.css"))
        if "vendor" not in path.parts
    )


@cache
def _layout_class() -> re.Pattern[str]:
    """Matches a Layout class `browser/layouts.css` owns, as a whole word."""
    sheet = css_stylesheet((ASSETS / "layouts.css").read_text(encoding="utf-8"))
    names = re.findall(r"\.(layout-[a-z-]+)", tinycss2.serialize(sheet))
    return re.compile(rf"\b({'|'.join(sorted(set(names)))})\b")


def _query_faults(tokens, at_rule: str, by_width: bool) -> Iterator[tuple[int, dict]]:
    """The line and values of each way a size query breaks `css-responsive-query`.
    `by_width` says whether it may read the window's width."""
    for block in tokens:
        if block.type != "() block":
            continue
        if any(token.type == "() block" for token in block.content):
            yield from _query_faults(block.content, at_rule, by_width)
            continue
        feature = next(
            (
                token
                for token in block.content
                if token.type == "ident" and _SIZE_FEATURE.fullmatch(token.lower_value)
            ),
            None,
        )
        if feature is None:
            continue
        name = feature.lower_value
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
            not by_width
            and at_rule != "container"
            and name.endswith(("width", "inline-size"))
        ):
            yield feature.source_line, {"kind": "media-width", "feature": name}
        if name.startswith(("min-", "max-")) and ":" in block.content:
            yield feature.source_line, {"kind": "legacy-feature", "feature": name}
        for token in css_tokens(block.content):
            if token.type == "dimension" and token.lower_unit not in ("rem", "em"):
                yield (
                    token.source_line,
                    {
                        "kind": "unit",
                        "unit": f"{token.representation}{token.unit}",
                    },
                )


def _declaration_faults(
    declaration, hover: bool, media: tuple[str, ...], motion_vars: frozenset[str]
) -> Iterator[tuple[str, dict]]:
    """The code and values of each rule a declaration breaks. `hover` says whether a
    selector of its rule reads `:hover`, and `media` holds the queries it stands under."""
    name, value = declaration.lower_name, _serialize(declaration.value)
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
    no_hover = any(
        _NO_HOVER.search(branch) for query in media for branch in query.split(",")
    )
    unguarded = hover and not any(
        "hover: hover" in query and "not" not in query for query in media
    )
    if unguarded and _HOVER_PAINT.fullmatch(name):
        if value not in ("none", "transparent"):
            yield (
                "css-hover-media",
                {
                    "kind": "hover-paint",
                    "property": name,
                    "value": value,
                },
            )
    elif (
        (unguarded or no_hover)
        and _is_motion(declaration, motion_vars)
        and not _NO_MOTION.fullmatch(value)
    ):
        yield (
            "css-hover-media",
            {
                "kind": "no-hover-motion" if no_hover else "hover-motion",
                "property": declaration.name,
                "value": value,
            },
        )
    if name == "z-index":
        layer = tinycss2.parse_one_component_value(declaration.value, True)
        if layer.type == "number" and not -1 <= layer.value <= 5:
            yield "css-page-layer-z-index", {"value": layer.representation}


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
    findings: list[Finding] = []
    motion_vars = motion_vars_from_css(
        (css,), shipped_motion_vars() if opts.motion_vars is None else opts.motion_vars
    )

    def add(code: str, line: int, **values) -> None:
        if opts.only_rules is None or code in opts.only_rules:
            findings.append(
                Finding(code, values={"sheet": sheet, "line": line, **values})
            )

    def check_text(text: str, line: int) -> None:
        if not opts.is_layouts_css and _layout_class().search(text):
            add("css-layout-isolation", line, kind="layout-class", subject=text)
        # --- css-no-defined-pseudo ---
        # Single-tree Effect UI renders widgets through `Seat` rather than registering
        # custom elements on Leaf pages, so `:defined` never matches a Leaf widget and
        # `:not(:defined)` would stay matched forever. Use `[data-lf-rendered]` instead.
        if _DEFINED.search(text):
            add("css-no-defined-pseudo", line, selector=text)

    def check_selector(text: str, line: int, scopes: tuple[str, ...]) -> None:
        check_text(text, line)
        if opts.is_package and ":host-context(" in text:
            add("css-layout-isolation", line, kind="host-context", subject=text)
        tree = selector_tree(text)
        for code, values in _selector_faults(
            tree, bool(scopes), opts.check_selector_subject_key
        ):
            named = {} if "anchor" in values else {"selector": text}
            add(code, line, **values, **named)
        # --- css-widget-shadow-scoped ---
        # `widget-shadow.css` is also loaded into the document layer, so every rule (or
        # an enclosing `@scope`) must name an `lf-` element/class or `:host`.
        if opts.check_widget_shadow_scoped and not any(
            map(_NAMED_WIDGET.search, (text, *scopes))
        ):
            add("css-widget-shadow-scoped", line, selector=text)

    def walk(
        nodes,
        selectors: list[str],
        media: tuple[str, ...] = (),
        scopes: tuple[str, ...] = (),
    ) -> None:
        hover = any(":hover" in text for text in selectors)
        for node in nodes:
            line = node.source_line
            if node.type == "declaration":
                for code, values in _declaration_faults(
                    node, hover, media, motion_vars
                ):
                    add(code, line, **values)
                if opts.is_layouts_css and _TYPOGRAPHY.match(node.lower_name):
                    add(
                        "css-layout-isolation",
                        line,
                        kind="layout-typography",
                        subject=node.lower_name,
                    )
            elif node.type == "qualified-rule":
                inner = _expanded(node.prelude, selectors)
                for text in inner:
                    check_selector(text, line, scopes)
                walk(css_block(node.content), inner, media, scopes)
            elif node.type == "at-rule" and not node.lower_at_keyword.endswith(
                "keyframes"
            ):
                keyword, prelude = node.lower_at_keyword, _serialize(node.prelude)
                if keyword in ("media", "import", "container"):
                    for at, values in _query_faults(
                        node.prelude, keyword, not opts.disallow_media_width
                    ):
                        add("css-responsive-query", at, at_rule=keyword, **values)
                if keyword == "scope":
                    check_text(prelude, line)
                    start = next(
                        (t for t in node.prelude if t.type == "() block"), None
                    )
                    for each in _split(start.content if start else (), ","):
                        text = _serialize(each)
                        for code, values in _scope_faults(selector_tree(text)):
                            add(code, line, selector=text, **values)
                walk(
                    css_block(node.content or ()),
                    selectors,
                    (*media, prelude) if keyword == "media" else media,
                    (*scopes, prelude) if keyword == "scope" else scopes,
                )

    walk(css_stylesheet(css), [])
    return findings
