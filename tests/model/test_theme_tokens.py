"""Leaf's styling names and token boundaries as a contract: every custom property is
named as Leaf's own, examples and bundled packages rely only on declared tokens, and
shipped stylesheets take colours, corner radii, elevations, motion timings and
page-layer z-indexes from the theme's tokens."""

import json
import re

import tinycss2
from interact_support import shipped_sheets
from tinycss2.ast import Declaration

from leaf.base.schema import ASSETS, BUNDLED_PACKAGES
from leaf.base.state import PLUGIN_ROOT
from leaf_dev.styling_names import (
    CLASS,
    NAME,
    code,
    documented,
    leaf_names,
    public_names,
    sources,
)

# A dependency's own properties, which Leaf sets or reads under the dependency's names.
DEPENDENCY = (
    "--wa-",
    "--pele-",
    "--trees-",
    "--pswp-",
    "--diffs-",
    "--plot-",
    "--divider-width",
    "--handle-size",
)
DECLARED = re.compile(
    r"(?<![\w-])(--[A-Za-z0-9_-]+)\s*:|@property\s+(--[A-Za-z0-9_-]+)"
)
COMMENT = re.compile(r"/\*.*?\*/", re.S)


def declared(text):
    return {a or b for a, b in DECLARED.findall(COMMENT.sub("", text))}


def test_every_property_leaf_declares_is_named_as_leaf_s():
    """A page's own CSS, or the framework it brings, declares custom properties on the
    same root Leaf's do, so a name they share sets Leaf's token too. Leaf's were bare
    (`--muted`, `--accent`, `--card`, `--sidebar`), which are also the names shadcn's
    tokens give a pale surface, a hover ground, a card and a sidebar's colour: on such a
    page the panel's quiet words took the surface's colour and read 1.1:1."""
    foreign = sorted(
        f"{sheet.relative_to(PLUGIN_ROOT)}: {name}"
        for sheet in shipped_sheets()
        for name in declared(sheet.read_text())
        if not name.startswith(("--lf-", *DEPENDENCY))
    )
    assert not foreign, (
        "these custom properties would meet a page's own names; start each with "
        "`--lf-`:\n  " + "\n  ".join(foreign)
    )


def test_what_leaf_teaches_reads_only_the_tokens_its_references_name():
    """An author learns Leaf's tokens from its examples, each widget's registry example
    and the packages' instructions, and copies what those read. Each `--lf-` property
    they read or set is one a reference names, or one the page declares for itself, so
    nothing an author copies is a name Leaf may change without notice."""
    public = documented(PLUGIN_ROOT)
    assert {"--lf-paper", "--lf-ink", "--lf-accent", "--lf-muted"} <= public, (
        "this reading has stopped finding the references' tokens"
    )
    taught = {}
    examples = PLUGIN_ROOT / "examples"
    for path in sorted(examples.rglob("*")):
        if path.suffix in {".html", ".css", ".js"} and path.is_file():
            taught[path.relative_to(PLUGIN_ROOT)] = path.read_text()
    for root in (ASSETS, BUNDLED_PACKAGES):
        for path in sorted(root.rglob("registry.json")):
            entries = json.loads(path.read_text())
            taught[path.relative_to(PLUGIN_ROOT)] = "\n".join(
                str(entry.get(key, ""))
                for name, entry in entries.items()
                if not name.startswith("$")
                for key in ("example", "instructions", "description")
            )
        for path in sorted(root.rglob("instructions/*.md")):
            taught[path.relative_to(PLUGIN_ROOT)] = path.read_text()

    def own(where, text):
        """What a page declares for itself, and what a package's sheets and modules
        declare, which its own instructions may name as its inputs."""
        names = declared(text)
        if where.parts[0] == "packages":
            for path in sources(PLUGIN_ROOT / where.parts[0] / where.parts[1]):
                names |= set(NAME.findall(path.read_text()))
        return names

    private = sorted(
        f"{where}: {name}"
        for where, text in taught.items()
        for name in set(NAME.findall(text)) - public - own(where, text)
        if name.startswith("--lf-")
    )
    assert not private, (
        "these teach a property no reference names; use a theme token "
        '(package-themes.md, "Theme tokens"), or name the property in the reference '
        "that owns it:\n  " + "\n  ".join(private)
    )


def test_a_bundled_package_names_only_the_names_of_leaf_s_its_references_declare():
    """A bundled package styles itself by the interface another author's package has
    (skills/leaf/SOUL.md, "Keep the foundation small and extensible"), so each of
    Leaf's names it leans on is one that author can learn from the references. A
    `--lf-` property a package's sheet or module names is Leaf's where Leaf's own code
    names it too, and an `lf-` class is Leaf's where a sheet of Leaf's styles it; any
    other is the package's own. Each of Leaf's is one a reference names, or for a
    class one a kernel idiom lets a page write. Any other name of Leaf's can change in
    any update, and a package that reads it then draws wrong with no error its author
    sees."""
    properties, classes = leaf_names(PLUGIN_ROOT)
    assert {"--lf-ink", "--lf-top"} <= properties and {"lf-ui", "lf-rows"} <= classes, (
        "this reading has stopped finding Leaf's own names"
    )
    public = public_names(PLUGIN_ROOT)
    leaned = [
        (source.relative_to(PLUGIN_ROOT), name)
        for source in sources(BUNDLED_PACKAGES)
        for name in (set(NAME.findall(code(source))) & properties)
        | (set(CLASS.findall(code(source))) & classes)
    ]
    assert len({name for _, name in leaned}) > 100, (
        "this reading has stopped finding what the packages read"
    )
    private = sorted(f"{where}: {name}" for where, name in leaned if name not in public)
    assert not private, (
        "these name a property or class of Leaf's that no reference declares. The "
        "declared interface stays small, so first take the name out of the package: "
        "move a token only this package reads into the package, or write the value "
        "from the declared tokens or with a declared class or role. Declare the name "
        "in the reference that owns it only where several packages read it, a theme "
        "chooses it, or it states a fact about the box that a sheet can't get another "
        'way (package-themes.md, "Theme tokens", for a token; module-controls.md, '
        '"Faces for a widget\'s parts", for a class):\n  ' + "\n  ".join(private)
    )


def test_every_token_a_reference_names_is_one_leaf_uses():
    """The references' tokens are the contract an author reads, so each names a property
    Leaf's own code knows: one a sheet declares or reads, as it reads an author's
    `--lf-bound`, or one a module sets or reads by name. A name nothing uses is a
    renamed or removed token the prose still teaches, and a rule written from it does
    nothing, with no error its author would see. Whether each property a sheet reads
    is also set is `test_every_token_a_sheet_reads_is_set_somewhere`'s to hold."""
    used = {
        name
        for source in sources(ASSETS, BUNDLED_PACKAGES, PLUGIN_ROOT / "src/leaf")
        for name in NAME.findall(code(source))
    }
    unused = sorted(documented(PLUGIN_ROOT) - used)
    assert not unused, f"the references name properties Leaf never uses: {unused}"


def test_no_token_is_only_another_name_for_one():
    """Each token a theme sets stands for something a theme author would set apart
    from every other token, so a token whose value is another token's, with no scope
    restating it, is a second name for one setting: every reader could read the token
    it names, as a mark of the agent's reads `--lf-accent` rather than a token of its
    own. A token another scope restates, as a surface restates `--lf-ground`, is a
    setting of its own."""
    tokens = COMMENT.sub("", (ASSETS / "styles/tokens.css").read_text())
    aliases = re.findall(
        r"(?<![\w-])(--lf-[\w-]+)\s*:\s*var\((--lf-[\w-]+)\)\s*;", tokens
    )
    assert aliases, "this reading has stopped finding tokens.css's declarations"
    sheets = [COMMENT.sub("", sheet.read_text()) for sheet in shipped_sheets()]
    only_names = sorted(
        f"{name}: var({target})"
        for name, target in aliases
        if sum(
            len(re.findall(rf"(?<![\w-]){re.escape(name)}\s*:", sheet))
            for sheet in sheets
        )
        == 1
    )
    assert not only_names, (
        "these tokens are only another name for the token they read, and no scope "
        "restates them; read the token they name instead:\n  " + "\n  ".join(only_names)
    )


# Sheets that own theme colour definitions and raw palette tokens.
COLOUR_TOKEN_OWNERS = {
    "browser/styles/tokens.css",
    "browser/styles/webawesome-tokens.css",
    "packages/reading/theme.css",
}
# Sheets that own corner-radius token definitions.
RADIUS_TOKEN_OWNERS = {
    "browser/styles/tokens.css",
    "browser/styles/webawesome-tokens.css",
}
# Sheets that may declare `--lf-motion-*` timings: the theme and runtime surfaces
# (`browser/AGENTS.md`, "Motion is brief and keeps the user oriented").
MOTION_TOKEN_OWNERS = {
    "browser/styles/tokens.css",
    "browser/runtime/chrome.css",
    "browser/styles/floating-panel.css",
    "browser/runtime/annotations/annotation-overlay/annotation-chrome.css",
}

COLOUR_FUNCTIONS = frozenset(
    {"rgb", "rgba", "hsl", "hsla", "oklch", "oklab", "hwb", "lab", "lch", "color"}
)
MASK_PROPERTIES = frozenset(
    {"mask", "mask-image", "-webkit-mask", "-webkit-mask-image"}
)
NON_COLOUR_PROPERTIES = frozenset(
    {
        "animation",
        "animation-name",
        "container-name",
        "content",
        "counter-increment",
        "counter-reset",
        "font-family",
        "grid-area",
        "grid-template-areas",
        "transition",
        "transition-property",
        "will-change",
    }
)
NAMED_COLOURS = frozenset(
    {
        "aliceblue",
        "antiquewhite",
        "aqua",
        "aquamarine",
        "azure",
        "beige",
        "bisque",
        "black",
        "blanchedalmond",
        "blue",
        "blueviolet",
        "brown",
        "burlywood",
        "cadetblue",
        "chartreuse",
        "chocolate",
        "coral",
        "cornflowerblue",
        "cornsilk",
        "crimson",
        "cyan",
        "darkblue",
        "darkcyan",
        "darkgoldenrod",
        "darkgray",
        "darkgreen",
        "darkgrey",
        "darkkhaki",
        "darkmagenta",
        "darkolivegreen",
        "darkorange",
        "darkorchid",
        "darkred",
        "darksalmon",
        "darkseagreen",
        "darkslateblue",
        "darkslategray",
        "darkslategrey",
        "darkturquoise",
        "darkviolet",
        "deeppink",
        "deepskyblue",
        "dimgray",
        "dimgrey",
        "dodgerblue",
        "firebrick",
        "floralwhite",
        "forestgreen",
        "fuchsia",
        "gainsboro",
        "ghostwhite",
        "gold",
        "goldenrod",
        "gray",
        "green",
        "greenyellow",
        "grey",
        "honeydew",
        "hotpink",
        "indianred",
        "indigo",
        "ivory",
        "khaki",
        "lavender",
        "lavenderblush",
        "lawngreen",
        "lemonchiffon",
        "lightblue",
        "lightcoral",
        "lightcyan",
        "lightgoldenrodyellow",
        "lightgray",
        "lightgreen",
        "lightgrey",
        "lightpink",
        "lightsalmon",
        "lightseagreen",
        "lightskyblue",
        "lightslategray",
        "lightslategrey",
        "lightsteelblue",
        "lightyellow",
        "lime",
        "limegreen",
        "linen",
        "magenta",
        "maroon",
        "mediumaquamarine",
        "mediumblue",
        "mediumorchid",
        "mediumpurple",
        "mediumseagreen",
        "mediumslateblue",
        "mediumspringgreen",
        "mediumturquoise",
        "mediumvioletred",
        "midnightblue",
        "mintcream",
        "mistyrose",
        "moccasin",
        "navajowhite",
        "navy",
        "oldlace",
        "olive",
        "olivedrab",
        "orange",
        "orangered",
        "orchid",
        "palegoldenrod",
        "palegreen",
        "paleturquoise",
        "palevioletred",
        "papayawhip",
        "peachpuff",
        "peru",
        "pink",
        "plum",
        "powderblue",
        "purple",
        "rebeccapurple",
        "red",
        "rosybrown",
        "royalblue",
        "saddlebrown",
        "salmon",
        "sandybrown",
        "seagreen",
        "seashell",
        "sienna",
        "silver",
        "skyblue",
        "slateblue",
        "slategray",
        "slategrey",
        "snow",
        "springgreen",
        "steelblue",
        "tan",
        "teal",
        "thistle",
        "tomato",
        "turquoise",
        "violet",
        "wheat",
        "white",
        "whitesmoke",
        "yellow",
        "yellowgreen",
    }
)
MOTION_PROPERTIES = frozenset(
    {
        "animation",
        "animation-delay",
        "animation-duration",
        "animation-timing-function",
        "transition",
        "transition-delay",
        "transition-duration",
        "transition-timing-function",
    }
)
RADIUS_KEYWORDS = frozenset({"inherit", "initial", "unset", "revert", "revert-layer"})


def _sheet_texts() -> dict[str, str]:
    return {
        sheet.relative_to(PLUGIN_ROOT).as_posix(): sheet.read_text(encoding="utf-8")
        for sheet in shipped_sheets()
    }


def _css_declarations(css: str):
    """Yield `(media, selector, declaration)` for every declaration outside `@keyframes`."""

    def visit(rules, media=(), selector=""):
        for rule in rules:
            if rule.type == "qualified-rule":
                here = tinycss2.serialize(rule.prelude).strip()
                items = tinycss2.parse_blocks_contents(
                    rule.content, skip_whitespace=True, skip_comments=True
                )
                for item in items:
                    if item.type == "declaration":
                        yield media, here, item
                    else:
                        yield from visit([item], media, here)
            elif rule.type == "at-rule" and rule.content is not None:
                if rule.lower_at_keyword == "keyframes":
                    continue
                next_media = (
                    (*media, tinycss2.serialize(rule.prelude).strip())
                    if rule.lower_at_keyword == "media"
                    else media
                )
                items = tinycss2.parse_blocks_contents(
                    rule.content, skip_whitespace=True, skip_comments=True
                )
                yield from visit(items, next_media, selector)

    yield from visit(tinycss2.parse_stylesheet(css, skip_comments=True))


def _var_reads(tokens) -> set[str]:
    names = set()
    for token in tokens:
        if token.type == "function":
            if token.lower_name == "var":
                for arg in token.arguments:
                    if arg.type == "ident" and arg.value.startswith("--"):
                        names.add(arg.value)
                        break
            names |= _var_reads(token.arguments)
        elif token.type in ("() block", "[] block", "{} block"):
            names |= _var_reads(token.content)
    return names


def _mask_only_properties(sheets: dict[str, str]) -> set[str]:
    """Custom properties consumed exclusively by CSS alpha-mask properties."""
    consumers: dict[str, set[str]] = {}
    for css in sheets.values():
        for _media, _sel, decl in _css_declarations(css):
            target = decl.name if decl.name.startswith("--") else decl.lower_name
            for read in _var_reads(decl.value):
                consumers.setdefault(read, set()).add(target)
    mask_only = set()
    changed = True
    while changed:
        changed = False
        for prop, targets in consumers.items():
            if prop not in mask_only and targets <= (MASK_PROPERTIES | mask_only):
                mask_only.add(prop)
                changed = True
    return mask_only


def _contains_raw_colour(tokens) -> bool:
    for token in tokens:
        if token.type == "hash":
            return True
        if token.type == "ident" and token.lower_value in NAMED_COLOURS:
            return True
        if token.type == "function":
            fn = token.lower_name
            if fn == "url":
                continue
            if fn in COLOUR_FUNCTIONS:
                first = next(
                    (
                        arg
                        for arg in token.arguments
                        if arg.type not in ("whitespace", "comment")
                    ),
                    None,
                )
                if not (
                    first and first.type == "ident" and first.lower_value == "from"
                ):
                    return True
            if _contains_raw_colour(token.arguments):
                return True
        elif token.type in ("() block", "[] block", "{} block"):
            if _contains_raw_colour(token.content):
                return True
    return False


def raw_colours(
    sheets: dict[str, str], owners: set[str] = COLOUR_TOKEN_OWNERS
) -> list[str]:
    """Raw paint colours and `@media (prefers-color-scheme)` outside token owners."""
    mask_props = MASK_PROPERTIES | _mask_only_properties(sheets)
    found = []
    for where, css in sheets.items():
        if where in owners:
            continue
        reported_media = set()
        for media, _sel, decl in _css_declarations(css):
            for cond in media:
                if "prefers-color-scheme" in cond:
                    key = (where, cond)
                    if key not in reported_media:
                        reported_media.add(key)
                        found.append(f"{where}:{decl.source_line} @media {cond}")
            name = decl.name if decl.name.startswith("--") else decl.lower_name
            if name in mask_props or name in NON_COLOUR_PROPERTIES:
                continue
            if _contains_raw_colour(decl.value):
                val = " ".join(tinycss2.serialize(decl.value).split())
                found.append(f"{where}:{decl.source_line} {decl.name}: {val}")
    return found


def raw_radii(
    sheets: dict[str, str], owners: set[str] = RADIUS_TOKEN_OWNERS
) -> list[str]:
    """Corner radii that write a raw length instead of a `--lf-r*` token or pill.

    A `var(--name)` naming a `--lf-r*` token passes; one naming a local custom property
    (such as `--lf-joined-start` or `--lf-diff-r-start`) is traced through every
    declaration of that property across `sheets`.
    """
    declared: dict[str, list[tuple[str, Declaration]]] = {}
    for where, css in sheets.items():
        for _media, _sel, decl in _css_declarations(css):
            if decl.name.startswith("--"):
                declared.setdefault(decl.name, []).append((where, decl))

    def is_radius_var(name: str, seen: frozenset[str]) -> bool:
        if name.startswith("--lf-r") or name in seen:
            return True
        holders = declared.get(name)
        if not holders:
            return False
        return all(
            holder_where in owners or tokens_ok(holder_decl.value, seen | {name})
            for holder_where, holder_decl in holders
        )

    def tokens_ok(tokens, seen: frozenset[str]) -> bool:
        for token in tokens:
            if token.type in ("whitespace", "comment"):
                continue
            if token.type == "literal" and token.value == "/":
                continue
            if token.type == "number" and token.value == 0:
                continue
            if token.type == "dimension" and (
                token.value == 0 or (token.lower_unit == "px" and token.value >= 999)
            ):
                continue
            if token.type == "percentage" and token.value in (0, 50, 100):
                continue
            if token.type == "ident" and token.lower_value in RADIUS_KEYWORDS:
                continue
            if token.type == "function" and token.lower_name in (
                "var",
                "calc",
                "min",
                "max",
                "clamp",
            ):
                names = _var_reads([token])
                if not names or not any(is_radius_var(name, seen) for name in names):
                    return False
                continue
            return False
        return True

    found = []
    for where, css in sheets.items():
        if where in owners:
            continue
        for _media, _sel, decl in _css_declarations(css):
            name = decl.lower_name
            if not re.fullmatch(r"border(?:-[a-z-]+)?-radius", name):
                continue
            if not tokens_ok(decl.value, frozenset()):
                val = " ".join(tinycss2.serialize(decl.value).split())
                found.append(f"{where}:{decl.source_line} {decl.name}: {val}")
    return found


def _has_raw_motion(tokens) -> bool:
    for token in tokens:
        if (
            token.type == "dimension"
            and token.lower_unit in ("ms", "s")
            and token.value != 0
        ):
            return True
        if token.type == "function":
            if token.lower_name == "cubic-bezier":
                return True
            if _has_raw_motion(token.arguments):
                return True
    return False


def raw_motion(
    sheets: dict[str, str], owners: set[str] = MOTION_TOKEN_OWNERS
) -> list[str]:
    """Non-zero motion durations or raw `cubic-bezier()` outside `--lf-motion-*` tokens."""
    found = []
    for where, css in sheets.items():
        if where == "browser/state.css":
            continue
        for _media, _sel, decl in _css_declarations(css):
            if decl.lower_name in MOTION_PROPERTIES and _has_raw_motion(decl.value):
                val = " ".join(tinycss2.serialize(decl.value).split())
                found.append(f"{where}:{decl.source_line} {decl.name}: {val}")
            elif (
                decl.name.startswith("--")
                and where not in owners
                and _has_raw_motion(decl.value)
            ):
                val = " ".join(tinycss2.serialize(decl.value).split())
                found.append(f"{where}:{decl.source_line} {decl.name}: {val}")
    return found


def high_z_indexes(sheets: dict[str, str]) -> list[str]:
    """Bare integer `z-index` values outside local stacking (`-1..5`) and the chrome ceiling."""
    found = []
    for where, css in sheets.items():
        if where == "browser/styles/tokens.css":
            continue
        for _media, sel, decl in _css_declarations(css):
            if decl.lower_name != "z-index":
                continue
            if where == "browser/elements.css" and sel == ":root > .lf-chrome":
                continue
            val = tinycss2.serialize(decl.value).strip()
            if re.fullmatch(r"-?\d+", val) and not (-1 <= int(val) <= 5):
                found.append(f"{where}:{decl.source_line} {sel} — z-index: {val}")
    return found


def _split_top(text: str, sep: str = ",") -> list[str]:
    parts, current, depth = [], [], 0
    for ch in text:
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
        if depth == 0 and ch == sep:
            parts.append("".join(current).strip())
            current = []
        else:
            current.append(ch)
    parts.append("".join(current).strip())
    return [part for part in parts if part]


def _shadow_layers(prop: str, val: str) -> list[str]:
    if prop != "filter":
        return _split_top(val, ",")
    layers = []
    for match in re.finditer(r"drop-shadow\(", val):
        depth, i = 1, match.end()
        while i < len(val) and depth:
            depth += (val[i] == "(") - (val[i] == ")")
            i += 1
        layers.append(val[match.end() : i - 1])
    return layers


def spelled_lifts(sheets: dict[str, str]) -> list[tuple[str, str, str]]:
    """Every declaration across `sheets` that spells a blurred shadow layer.

    Mirrors the theme's contract (`tokens.css`, `--lf-raise-*`): a ring writes
    `0 0 0 Npx` (zero blur) and an inset band writes `inset …`, so a third top-level
    length that is non-zero identifies an elevation lift.
    """
    found = []
    for where, css in sheets.items():
        for _media, sel, decl in _css_declarations(css):
            prop = decl.name if decl.name.startswith("--") else decl.lower_name
            if prop not in ("box-shadow", "filter") and not prop.startswith("--"):
                continue
            val = " ".join(tinycss2.serialize(decl.value).split())
            if not val or val == "none":
                continue
            expanded = re.sub(r"var\(--lf-raise-\d-(?:drop|blur)\)", "8px", val)
            lifts = []
            for layer in _shadow_layers(prop, expanded):
                if re.search(r"(^|\s)inset(\s|$)", layer):
                    continue
                depth, outside = 0, []
                for ch in layer:
                    if ch == "(":
                        depth += 1
                        outside.append(" ")
                    elif ch == ")":
                        depth -= 1
                        outside.append(" ")
                    else:
                        outside.append(" " if depth else ch)
                lengths = [
                    tok
                    for tok in "".join(outside).split()
                    if re.fullmatch(r"-?(?:\d*\.)?\d+(?:px)?", tok)
                ]
                if (
                    len(lengths) >= 3
                    and float(lengths[2].removesuffix("px")) != 0
                    and any(tok.endswith("px") for tok in lengths)
                ):
                    lifts.append(layer.strip())
            if lifts:
                found.append((f"{where}:{decl.source_line} {sel}", prop, val))
    return found


def test_every_colour_comes_from_a_theme_token():
    """Colours outside the theme's token files (`tokens.css`, `webawesome-tokens.css`,
    `packages/reading/theme.css`) come from theme tokens, relative colours derived from
    them, or system colours — never hardcoded hex/rgb/named values or call-site
    `@media (prefers-color-scheme)` branches. CSS alpha masks are exempt."""
    found = raw_colours(_sheet_texts())
    assert not found, (
        "hardcoded colour or scheme override outside token files; read a theme token "
        "(styles/tokens.css) or derive with color-mix() / relative colour syntax:\n  "
        + "\n  ".join(found)
    )


def test_every_corner_radius_names_a_theme_token():
    """A box's corners follow the theme's `--lf-r*` ladder (`tokens.css`) so one length
    squares or rounds every corner; only `0` and pill/circle radii (`50%`, `100%`,
    `999px`) stand outside it."""
    found = raw_radii(_sheet_texts())
    assert not found, (
        "raw corner radius; name --lf-r-s, --lf-r, --lf-r-l, --lf-r-in (or 999px / 50% "
        "for a pill or circle):\n  " + "\n  ".join(found)
    )


def test_every_motion_timing_names_a_motion_token():
    """Motion durations and custom easing curves come from `--lf-motion-*` tokens
    declared in `tokens.css` or a runtime surface's own sheet (`browser/AGENTS.md`,
    "Motion is brief and keeps the user oriented")."""
    found = raw_motion(_sheet_texts())
    assert not found, (
        "hardcoded motion timing or cubic-bezier(); name a --lf-motion-* token:\n  "
        + "\n  ".join(found)
    )


def test_every_page_layer_z_index_names_the_stacking_ladder():
    """Only local stacking contexts (`-1..5`) write a bare integer `z-index`; every
    surface lifted over the page names a `--lf-z-*` rung from `tokens.css`."""
    found = high_z_indexes(_sheet_texts())
    assert not found, (
        "raw z-index outside local stacking (-1..5); name a --lf-z-* rung in "
        "styles/tokens.css:\n  " + "\n  ".join(found)
    )


def test_every_lift_names_one_of_the_theme_s_heights():
    """Every elevation shadow across all shipped stylesheets names one of the theme's
    three heights (`--lf-raise-1` to `--lf-raise-3` in `tokens.css`), each cast in
    `--lf-shade` so light and dark schemes both answer for it."""
    lifted = spelled_lifts(_sheet_texts())
    heights = {prop for _where, prop, _val in lifted if prop.startswith("--lf-raise-")}
    assert heights == {"--lf-raise-1", "--lf-raise-2", "--lf-raise-3"}, (
        f"found {sorted(heights)} instead of --lf-raise-1..3; the lift check is broken"
    )
    spelled = [
        f"{where} — {prop}: {val}"
        for where, prop, val in lifted
        if not prop.startswith("--lf-raise-")
    ]
    assert not spelled, (
        "lifts writing their own geometry instead of naming --lf-raise-*:\n  "
        + "\n  ".join(spelled)
    )
    raw = [
        f"{where} — {prop}: {val}"
        for where, prop, val in lifted
        if "var(--lf-shade)" not in val
    ]
    assert not raw, "heights not cast in var(--lf-shade):\n  " + "\n  ".join(raw)


def test_theme_token_checks_refuse_raw_values():
    """Fault controls proving each static CSS token check catches raw drift while
    passing token-derived and semantic forms."""
    ok = {
        "packages/x/defaults.css": """
          .a {
            color: var(--lf-ink);
            background: color-mix(in srgb, var(--lf-paper) 90%, transparent);
            border-color: rgb(from var(--lf-accent) r g b / 40%);
            border-radius: var(--lf-r);
            transition: opacity var(--lf-motion-disclosure) var(--lf-motion-ease),
              visibility 0s var(--lf-motion-disclosure);
            z-index: 2;
            box-shadow: 0 0 0 1px var(--lf-border), var(--lf-raise-1);
          }
          .pill { border-radius: 999px; }
          .inner { border-radius: calc(var(--lf-r-l) - 1px); }
          .aliased { --lf-local-r: var(--lf-r); border-radius: var(--lf-local-r); }
          .fade { --lf-mask: linear-gradient(#000, transparent); mask-image: var(--lf-mask); }
        """
    }
    assert raw_colours(ok) == []
    assert raw_radii(ok) == []
    assert raw_motion(ok) == []
    assert high_z_indexes(ok) == []
    assert spelled_lifts(ok) == []

    bad = {
        "packages/x/defaults.css": """
          @media (prefers-color-scheme: dark) { .d { color: var(--lf-ink); } }
          .hex { color: #333; }
          .fn { background: rgba(0, 0, 0, 0.2); }
          .named { border-color: gray; }
          .rad { border-radius: 5px; }
          .mix-rad { border-radius: var(--lf-r) 4px; }
          .indirect-rad { --lf-bad-r: 7px; border-radius: var(--lf-bad-r); }
          .dur { transition: opacity 150ms ease; }
          .curve { transition-timing-function: cubic-bezier(0.4, 0, 0.2, 1); }
          .pkg-tok { --lf-motion-custom: 120ms; }
          .z { z-index: 99; }
          .lift { box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15); }
          .drop { filter: drop-shadow(0 2px 6px var(--lf-shade)); }
        """
    }
    assert len(raw_colours(bad)) == 5  # @media + #333 + rgba + gray + lift's rgba
    assert len(raw_radii(bad)) == 3
    assert len(raw_motion(bad)) == 3
    assert len(high_z_indexes(bad)) == 1
    assert len(spelled_lifts(bad)) == 2
