"""Layer input resolution, composition and content identity, and which Leaf runs:
this process (`running_leaf`) and a page's server (`other_serving_leaf`).

A page's layer record (`registry.storage.LAYER`) selects two compositions, held
together by the packages the selection resolves to, for the process or in the page's
memory (`_held`), and each is refused as a registry fault (`layer-unavailable`) where
the selection no longer resolves or composes. Its vocabulary (`selected_vocabulary`,
`LayerVocabulary`) is all a reader of the page needs, merged and stamped but not
validated. The full composition
(`selected_layer`, `LayerComposition`) is built over that vocabulary, validates its
registry, and reads and validates every sheet and module the layer serves;
`validation.command.cmd_check` and
`http.page_endpoint` compose it so that `page check` and `server start` refuse a
package that no longer composes (`layer-registry.md`)."""

import hashlib
import json
import re
import subprocess
from collections.abc import Callable, Mapping, Sequence
from contextlib import suppress
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import cache, cached_property
from pathlib import Path

import tinycss2

from leaf.base import state
from leaf.base.files import file_stamp
from leaf.base.locations import first_overlap, path_location, paths_same
from leaf.base.machine import package_store
from leaf.base.page_memory import Stamped, memo, once
from leaf.base.refusals import Refused
from leaf.base.schema import (
    ASSETS,
    BUNDLED_PACKAGES,
    DEFAULT_PACKAGE,
    HTML_NAME,
    INSTRUCTIONS_DIR,
    JAVASCRIPT_SUFFIXES,
    KERNEL,
    KERNEL_FILES,
    LAYER_DIRS,
    RUNTIME_DIRS,
    RUNTIME_ENTRY,
    kernel_registry,
)
from leaf.base.server import running_server
from leaf.source.capture_refusals import artifact_error
from leaf.source.package import (
    Package,
    forget_packages,
    read_package,
    shared_package,
)
from leaf.source.registry.contract import MODULES, is_element_name, registry_error
from leaf.source.styles import CssReading, composed_css, css_stylesheet, read_css


@cache
def bundled_packages() -> dict[str, Path]:
    """The packages this Leaf ships, by name, as this process first found them."""
    return {path.name: path for path in BUNDLED_PACKAGES.iterdir() if path.is_dir()}


def named_package(name: str) -> Path | None:
    """Select one installed snapshot or the bundled package with this name.

    Installed names are atomically replaced symlinks into immutable snapshots. Resolve
    the link once, so a reader keeps one complete package even when another install
    publishes that name. An installed package deliberately overrides a bundled one.
    """
    installed = package_store() / "names" / name
    if installed.is_symlink():
        snapshot = installed.resolve()
        if not snapshot.is_dir():
            raise Refused(
                f"installed package {name!r} has lost {snapshot}; install it again"
            )
        return snapshot
    return bundled_packages().get(name)


def selectable_packages() -> dict[str, Path]:
    """Each package a bare name selects, in name order, resolved as
    `named_package` resolves it: an installed package in place of a bundled one of
    its name. One whose files are gone is left out, and selecting it says why."""
    names = set(bundled_packages())
    installed = package_store() / "names"
    if installed.is_dir():
        names |= {path.name for path in installed.iterdir()}
    packages = {}
    for name in sorted(names):
        with suppress(Refused):
            if (root := named_package(name)) is not None:
                packages[name] = root
    return packages


def resolve_packages(selected: tuple[str, ...], base: Path) -> list[Path]:
    """Resolve package selections without changing their order.

    A bare name selects an installed or bundled package. Other relative paths
    resolve against `base`: the working directory of the `page init` naming them, or
    the page directory for the copies its record names (`vendoring`). A `~` path
    stays portable across the user's machines. Absolute paths are refused because
    `$layer.packages` is served with the page.
    """
    packages = []
    for value in selected:
        if re.fullmatch(HTML_NAME, value):
            named = named_package(value)
            if named is None:
                raise Refused(
                    f"unknown package {value!r}; `leaf package list` prints the names "
                    f"this machine can select, or use './{value}' for a "
                    "project-relative package path"
                )
            if named != DEFAULT_PACKAGE:
                packages.append(named)
            continue
        package_path = Path(value)
        if package_path.is_absolute():
            raise Refused(
                f"package {value!r} is absolute; use a bundled name, "
                "explicit project-relative path, or ~ path so the page "
                "does not publish a machine path"
            )
        root = package_path.expanduser()
        if not root.is_absolute():
            root = base / root
        if not (root.exists() or root.is_symlink()):
            raise Refused(f"package {value!r} is not a directory")
        packages.append(root)
    return packages


def layer_roots(selected: tuple[str, ...] = (), base: Path | None = None) -> list[Path]:
    """Where the kernel, the bundled default and the explicitly selected packages stand,
    in order, a path selection resolving against `base` or else the working directory."""
    return [ASSETS, DEFAULT_PACKAGE, *resolve_packages(selected, base or Path.cwd())]


def read_layer(roots: Sequence[Path]) -> tuple[Package, ...]:
    """The package at each of `roots` (`layer_roots`), read once and refused where one is
    misshapen: read for this process where nothing writes to it, which holds for Leaf's
    own, those it ships and the installed ones (`package.shared_package`), and otherwise
    now."""
    snapshots = (package_store() / "snapshots").resolve()
    packages = (
        kernel_package()
        if root == ASSETS
        else shared_package(root)
        if ships(root) or root.is_relative_to(snapshots)
        else read_package(root)
        for root in roots
    )
    return tuple(package.sound() for package in packages)


def layer_inputs(
    selected: tuple[str, ...] = (), base: Path | None = None
) -> tuple[Package, ...]:
    """The packages of the layer a selection makes, in order (`layer_roots`)."""
    return read_layer(layer_roots(selected, base))


def kernel_package(read: Callable[..., Package] = shared_package) -> Package:
    """What Leaf's own browser directory gives every layer."""
    return read(ASSETS, KERNEL_FILES, ("widgets",))


def runtime_packages(
    read: Callable[..., Package] = shared_package,
) -> tuple[Package, Package]:
    """What the Leaf serving a page supplies beside its layer (`runtime_selection`):
    the runtime's source modules and the kernel compiled from them, empty where none
    is built."""
    return (
        read(ASSETS, (RUNTIME_ENTRY,), RUNTIME_DIRS),
        read(KERNEL, (RUNTIME_ENTRY,), ("runtime",)),
    )


def package_layer(package: Package) -> tuple[Package, ...]:
    """The layer a page selecting this package alone composes: the mandatory layer,
    then this package, once."""
    layer = layer_inputs()
    if package.root == ASSETS:
        return layer
    return (
        *(each for each in layer if not paths_same(each.root, package.root)),
        package,
    )


def refuse_overlap(packages: Sequence[Package]) -> None:
    """Refuse a layer two of whose packages share a file or directory."""
    placed = [
        (package.root, [(path, path_location(path)) for path in package.paths])
        for package in packages
    ]
    for index, (left_root, left_paths) in enumerate(placed):
        for right_root, right_paths in placed[index + 1 :]:
            if overlap := first_overlap(left_paths, right_paths):
                left, right = overlap
                raise Refused(
                    f"layer inputs {left_root} and {right_root} overlap at {left} and "
                    f"{right}; package scopes must be separate"
                )


# The document's cascade tiers rank each of Leaf's rules by whose element it styles, and
# seat a page's base layer between the two kinds. Rules for the author's own elements
# (`lf-theme`: the kernel's tokens and page shell, markup's reading face, the faces of
# the page's own controls, the marks and focus band Leaf draws on any element, and each
# package's theme.css) stand below the page's `base`. Leaf's rules for its own elements
# stand above it: the kernel's faces for Leaf's controls and surfaces, every widget
# package's defaults, and each widget module's adopted sheet
# (runtime/lib/base-layer.js) share `lf-base`, so specificity, then order, rank their
# rules. The kernel's Layouts sit above it. Package overrides sit above those defaults
# and the Layouts (`lf-overrides`), so a package styles every page the way the page's
# own sheet styles one. Semantic state follows: retirement must outrank a package's
# default box and a Layout's arrangement. Inline widget motion outranks them too.
# Chrome and apparatus marks stay unlayered to beat page and widget alike;
# runtime/base/stylesheets.js owns their precedence and defaults. The chrome's
# form-control clearing (`lf-reset`, runtime/chrome.css) stays below everything that
# chooses a face.
#
# Two names a page may give its layers rank among Leaf's tiers. A reset zeroes margins,
# borders and control faces on every element, so `reset` stands under every tier and
# applies wherever neither Leaf nor the page's theme says anything. A framework's base
# layer holds its reset beside the author's own element rules, as Tailwind keeps
# preflight in `base`, so `base` outranks the theme's look for the author's content, an
# `h1` the author sized there included, and loses to Leaf's faces for what it draws. A
# cascade layer ranks where its name is first declared, and Leaf's theme leads the
# document's head, so this one statement places `reset` and `base` whichever page sheet
# names them later. Every other layer the page names follows Leaf's tiers and outranks
# them, as the page's unlayered rules do, so a framework's components and utilities
# restyle what Leaf draws. A shadow tree takes no page rule, so it names only Leaf's
# tiers (`SHADOW_LAYERS`), where `lf-shadow` holds shared shadow rules above adopted
# widget sheets and below package overrides.
PAGE_RESET_LAYER = "reset"
PAGE_BASE_LAYER = "base"
THEME_LAYERS = ("lf-reset", "lf-theme")
PART_LAYERS = ("lf-base", "lf-layouts", "lf-overrides", "lf-state")
SHADOW_LAYERS = (
    "lf-reset",
    "lf-base",
    "lf-layouts",
    "lf-shadow",
    "lf-overrides",
    "lf-state",
)
DOCUMENT_LAYERS = (PAGE_RESET_LAYER, *THEME_LAYERS, PAGE_BASE_LAYER, *PART_LAYERS)
DOCUMENT_LAYER_ORDER = f"@layer {', '.join(DOCUMENT_LAYERS)};\n"

# Text Leaf draws from markup — message bodies, thread summary bodies, and rendered
# Markdown — wears Leaf's code and prose faces whatever the page's theme
# (styles/components/code-face.css, prose-face.css). In the document that face stands
# scoped to these containers at the head of `lf-base` (`composed_sheets`): a framework's
# reset in `base` leaves a message's lists and code blocks as Leaf drew them, while
# `:scope [data-lf-gen]` stops the face at nested widget internals without matching the
# message row (`.lf-msg[data-lf-gen]`, above `.lf-msg-body`) or a `.lf-markdown-body`
# container that carries `data-lf-gen` itself.
DRAWN_TEXT = ":where(.lf-msg-body, .lf-summary-text, .lf-markdown-body)"
DRAWN_SCOPE = f"{DRAWN_TEXT}, {DRAWN_TEXT} [data-lf-authored]"
DRAWN_LIMIT = ".lf-chrome, :scope [data-lf-gen]"
# Echoed inline phrasing drawn by `drawInline` (`lib/inline.ts`) in chrome, tooltips,
# and generated widget UI wears the same inline face (`inline-face.css`) as page prose.
DRAWN_PHRASING = ".lf-phrasing"

# Where each style rule of a package's chrome.css stands: in the chrome's scope, so it
# matches only what the chrome holds, and under its root at two ids' weight, which no
# rule of Leaf's chrome carries.
CHROME_RESTYLE = "@scope (.lf-chrome) {{ :scope:not(#\\#):not(#\\#) {{ {} }} }}"
# The group rules whose own rules are rewritten too. Every other at-rule, such as
# @font-face, @keyframes or a @layer statement, stays as written where it stands.
CHROME_RESTYLE_GROUPS = frozenset(
    {"media", "supports", "container", "layer", "starting-style"}
)


def _holds_scope(nodes) -> bool:
    """Whether any rule among `nodes`, at any depth, is an @scope."""
    for node in nodes:
        keyword = getattr(node, "lower_at_keyword", None) or (
            node.lower_value if node.type == "at-keyword" else None
        )
        if keyword == "scope":
            return True
        for child in ("prelude", "content", "arguments"):
            if (tokens := getattr(node, child, None)) and _holds_scope(tokens):
                return True
    return False


def chrome_restyle(sheet: str, source: Path) -> str:
    """A package's chrome.css as the chrome's sheet takes it, above Leaf's own rules.

    The chrome's rules stand outside every layer, so they beat the page and every
    package; a theme restyles the chrome on purpose only from here. Each style rule,
    in its place and inside whatever conditions hold it, is nested in
    `CHROME_RESTYLE`, so it reaches only what the chrome holds and wins over Leaf's
    chrome rules whatever selector either writes. Nested, its selector is relative to
    the chrome's root, so one keyed on the page around the chrome places `&` for that
    root (`:root.dark & [part~="panel"]`). A rule inside a @layer stays layered, and so
    loses to every unlayered chrome rule. Any other at-rule is global, as anywhere in
    CSS. A package names what it restyles by part (`[part~="panel"]`), the chrome's
    public names for its surfaces; its other classes are private and change without
    notice. What the browser would drop as invalid is dropped here too, a rule whose
    selector holds `;` included, which nesting would read as a declaration and a rule.

    A sheet holding @scope is refused: at its top it would set a scope of its own
    beside the chrome's, reaching the page, and nested in a rule Chromium matches
    nothing in it.
    """
    rules = css_stylesheet(sheet)
    if _holds_scope(rules):
        raise Refused(
            f"{source} holds @scope; Leaf already scopes chrome.css to its chrome, "
            "so write its rules without one"
        )

    def restyled(nodes):
        parts = []
        for node in nodes:
            # A `;` in a selector makes it invalid where it stands, but once nested
            # it would end a declaration and leave the rest a rule of its own.
            if node.type == "error" or (
                node.type == "qualified-rule"
                and any(token == ";" for token in node.prelude)
            ):
                continue
            if node.type == "qualified-rule":
                parts.append(CHROME_RESTYLE.format(tinycss2.serialize([node])))
            elif (
                node.type == "at-rule"
                and node.content is not None
                and node.lower_at_keyword in CHROME_RESTYLE_GROUPS
            ):
                inner = restyled(tinycss2.parse_rule_list(node.content))
                prelude = tinycss2.serialize(node.prelude)
                parts.append(f"@{node.at_keyword}{prelude}{{{inner}}}")
            else:
                parts.append(tinycss2.serialize([node]))
        return "".join(parts)

    return restyled(rules)


def composed_sheets(inputs: Sequence[Package]) -> dict[str, CssReading]:
    """The layer's three stylesheets: each contribution in its role's cascade tier,
    in input order. Leaf places sheets and rewrites none of their rules but
    chrome.css's, which it nests in the chrome (`chrome_restyle`).

    A sheet's filename sets its role, by whose elements its rules style (`THEME_LAYERS`,
    `PART_LAYERS`). theme.css holds a theme's rules for the author's own content, such
    as the bundled `reading` look's, in lf-theme, below the page's `base` layer.
    defaults.css holds a package's defaults for what Leaf draws, its widgets' and its
    rules for Leaf's idioms and controls, in lf-base, above the page's `base` and below
    Layouts. A thread's transcript holds layer markup wherever it is drawn, and a widget
    can seat one in its shadow tree, such as a diff's line threads, so every shadow tree
    also takes theme.css and defaults.css within `@scope (.lf-thread-transcript)`, in
    lf-shadow after the package's widget-shadow.css, the order they hold against the
    shared sheets in the document: a message's markup wears its packages' look there as
    in the document, and the tree's own elements take none of it.
    widget-shadow.css holds rules for both trees, in lf-base in the
    document and lf-shadow in every declared shadow tree. Leaf adds no scope around
    either, so each names the widgets it styles: by tag in the document, and by
    `:host(tag)` in a shadow tree, where a rule reaches everything the tree holds,
    including core views placed there, such as a diff's threads. overrides.css
    holds rules meant to win over every package's defaults and the Layouts, in
    lf-overrides. A theme reaches shadow trees through the custom properties they
    inherit. chrome.css restyles Leaf's chrome, which takes it above its own rules
    (`chrome_restyle`, `revision_delivery.delivery_sheets`). Each sheet
    is read with its relative imports (`Package.sheet`).

    The document reads every tier from theme.css, whose first rule orders them
    (`DOCUMENT_LAYER_ORDER`). The kernel's sheets stand in both lf-theme and lf-base. In
    lf-theme are the faces of the author's own elements (styles/markup.css) and
    base.css. In lf-base are the faces of what Leaf draws (styles/control-face.css,
    styles/parts.css) and elements.css, after markup's reading face and the page
    controls' faces (styles/page-control-face.css, styles/vendor/page-controls.css),
    which are scoped to the text Leaf draws (`DRAWN_TEXT`). The reading face's own layer
    makes it the lowest of lf-base, as it is the lowest of lf-theme. A shadow tree reads
    the shared halves together (shadow.css), with markup's reading face and the page
    controls' faces (styles/vendor/page-controls.css) only within `DRAWN_TEXT`, since a
    tree's own elements are the widget's rather than the page's markup, and what it slots
    wears the document's sheets. Its native controls' default face
    (styles/control-face.css) stands in lf-reset there, below the rules a widget adopts,
    as that sheet's header explains. The kernel's Layouts and semantic state retain their
    own tiers. Page CSS remains unlayered.
    """
    kernel, *packages = inputs
    if "base.css" not in kernel.files:
        raise Refused("the incoming layer has no base.css")
    theme = [DOCUMENT_LAYER_ORDER]
    parts = []
    shadow = [f"@layer {', '.join(SHADOW_LAYERS)};\n"]
    chrome = []

    def sheet(package, name):
        return package.marked_sheet(name) if name in package.files else ""

    def place(sheets, tier, package, name):
        if name in package.files:
            sheets.append(f"@layer {tier} {{\n{sheet(package, name)}}}\n")

    shadow.insert(0, sheet(kernel, "styles/shadow-leading.css"))
    place(theme, "lf-theme", kernel, "styles/markup.css")
    place(theme, "lf-theme", kernel, "base.css")
    inline_face = sheet(kernel, "styles/components/inline-face.css")
    drawn_faces = "".join(
        (
            inline_face,
            sheet(kernel, "styles/components/code-face.css"),
            sheet(kernel, "styles/components/prose-face.css"),
        )
    )
    page_controls = sheet(kernel, "styles/vendor/page-controls.css")
    drawn_controls = sheet(kernel, "styles/page-control-face.css") + page_controls
    if drawn_faces:
        parts.append(
            f"@layer lf-base {{\n@layer lf-reading-face {{\n"
            f"@scope ({DRAWN_SCOPE}) to ({DRAWN_LIMIT}) {{\n"
            f"{drawn_faces}}}\n}}\n}}\n"
        )
    if inline_face:
        parts.append(
            f"@layer lf-base {{\n@layer lf-reading-face {{\n"
            f"@scope ({DRAWN_PHRASING}) {{\n"
            f"{inline_face}}}\n}}\n}}\n"
        )
    if drawn_controls:
        parts.append(
            f"@layer lf-base {{\n@scope ({DRAWN_SCOPE}) to ({DRAWN_LIMIT}) {{\n"
            f"{drawn_controls}}}\n}}\n"
        )
    place(parts, "lf-base", kernel, "styles/control-face.css")
    place(parts, "lf-base", kernel, "styles/parts.css")
    place(parts, "lf-base", kernel, "elements.css")
    place(shadow, "lf-reset", kernel, "styles/control-face.css")
    if drawn_faces:
        shadow.append(
            f"@layer lf-shadow {{\n@layer lf-reading-face {{\n"
            f"@scope ({DRAWN_SCOPE}) to ({DRAWN_LIMIT}) {{\n"
            f"{drawn_faces}}}\n}}\n}}\n"
        )
    if inline_face:
        shadow.append(
            f"@layer lf-shadow {{\n@layer lf-reading-face {{\n"
            f"@scope ({DRAWN_PHRASING}) {{\n"
            f"{inline_face}}}\n}}\n}}\n"
        )
    if page_controls:
        shadow.append(
            f"@layer lf-shadow {{\n@scope ({DRAWN_SCOPE}) to ({DRAWN_LIMIT}) {{\n"
            f"{page_controls}}}\n}}\n"
        )
    place(shadow, "lf-shadow", kernel, "shadow.css")
    for package in packages:
        place(theme, "lf-theme", package, "theme.css")
        place(parts, "lf-base", package, "widget-shadow.css")
        place(shadow, "lf-shadow", package, "widget-shadow.css")
        place(parts, "lf-base", package, "defaults.css")
        for name in ("theme.css", "defaults.css"):
            if name in package.files:
                shadow.append(
                    f"@layer lf-shadow {{\n@scope (.lf-thread-transcript) {{\n"
                    f"{sheet(package, name)}}}\n}}\n"
                )
        place(parts, "lf-overrides", package, "overrides.css")
        if "chrome.css" in package.files:
            source = package.root / "chrome.css"
            chrome.append(chrome_restyle(package.sheet("chrome.css").text, source))
    state = sheet(kernel, "state.css")
    parts += [sheet(kernel, "layouts.css"), state]
    shadow.append(state)
    return {
        "theme.css": composed_css("".join((*theme, *parts))),
        "shadow.css": composed_css("".join(shadow)),
        "chrome.css": read_css("".join(chrome)),
    }


def composed_instructions(packages: Sequence[Package]) -> dict[str, dict[str, str]]:
    """Package instructions by sorted audience, then by package in the order
    `packages` lists them. A file holding only whitespace adds nothing."""
    parts: dict[str, dict[str, str]] = {}
    for package in packages:
        for path in package.under(INSTRUCTIONS_DIR):
            if text := package.text(path).strip():
                parts.setdefault(Path(path).stem, {})[package.name] = f"{text}\n"
    return dict(sorted(parts.items()))


@dataclass(frozen=True, eq=False)
class LayerVocabulary:
    """The part of a layer a reader of a page needs: the merged registry, the paths
    of the files the layer's `widgets/` directory serves, the packages' instructions
    by audience and package (`composed_instructions`), and the layer's identity.

    Reading a page's documents, state or instructions needs only this
    (`vocabulary.page_vocabulary`, `vocabulary.cmd_reference`), so it is composed
    apart from the layer's files (`LayerComposition`), which Leaf parses only to
    serve, export, check or inspect a page, or to capture a revision whose markup
    names one of them."""

    registry: dict
    widgets: frozenset[str]
    instructions: dict[str, dict[str, str]]
    # The packages composed, in order.
    packages: tuple[Package, ...]

    @cached_property
    def identity(self) -> str:
        """The layer's identity (`layer_identity`), digested on first use, which a
        reader of the page's documents, such as a hook, never makes."""
        return layer_identity(self.packages)


@dataclass(frozen=True, eq=False)
class LayerComposition:
    vocabulary: LayerVocabulary
    # Every file the layer serves, by its rooted page path.
    files: dict[str, bytes]
    # The reading of each stylesheet it composed.
    sheets: dict[str, CssReading]

    @cached_property
    def files_digest(self) -> str:
        """Identify the bytes the layer serves (`files`), which a browser runs."""
        return files_identity(self.files)


def selected_layer(record: dict, page_dir: Path) -> LayerComposition:
    """The layer, with every file it serves, that this Leaf composes to serve, export
    or check the page at `page_dir` whose layer record is `record`: the packages the
    record selects, in the order it lists them, from the core and bundled packages,
    the user's installed ones, as this process first read them, and the copies the
    page holds of packages it selects by path. Refused as a registry fault where a
    selected package is gone or invalid.

    A page records only its selection (`registry.storage.LAYER`), so every Leaf
    that serves, checks or exports it composes its own layer, the way it supplies
    its own runtime (`runtime_selection`). `_held` says for how long it is kept."""
    try:
        packages, held = _held(record, page_dir)

        def compose() -> LayerComposition:
            refuse_overlap(packages)
            return _composition(packages, held, shipped=False)

        return once(held, "layer", compose)
    except Refused as error:
        raise registry_error("layer-unavailable", error=str(error)) from None


def selected_vocabulary(record: dict, page_dir: Path) -> LayerVocabulary:
    """The vocabulary of the layer `selected_layer` composes for the same record, all
    a reader of the page's documents needs, without composing the layer's files, held
    with that layer. Refused as `selected_layer` refuses a selected package that is
    gone or whose registry can't be read or merged. Its registry is not validated
    (`compose_vocabulary`).

    Each call resolves the selection anew, and a `package install` between two calls
    points an installed name at another snapshot (`named_package`). So a reading that
    needs several of the layer's facts takes them all from one call, which it passes
    to `layer_vocabulary` and `layer_widgets`."""
    try:
        packages, held = _held(record, page_dir)
        return once(held, "vocabulary", lambda: compose_vocabulary(packages))
    except Refused as error:
        raise registry_error("layer-unavailable", error=str(error)) from None


def selected_registry(record: dict, page_dir: Path) -> dict:
    """The registry of the layer `selected_vocabulary` composes for the same record,
    refused where it is invalid too."""
    from leaf.source.registry.validation import incoming_registry

    try:
        return incoming_registry(layer_inputs(tuple(record["packages"]), page_dir))
    except Refused as error:
        raise registry_error("layer-unavailable", error=str(error)) from None


def layer_metadata(record: dict, vocabulary: LayerVocabulary) -> dict:
    """What the layer `record` selects is to a document delivered in it, the
    `$layer` of the registry it loads (`runtime_selection.executing`): the selection,
    and the identity of the layer this Leaf composes from it, which the document
    compares with each answer's (`layer_identity`). `vocabulary` is the layer
    `selected_vocabulary` composed for `record`."""
    return {"packages": list(record["packages"]), "identity": vocabulary.identity}


def layer_vocabulary(record: dict, vocabulary: LayerVocabulary) -> dict:
    """The registry of `vocabulary`, the layer `record` selects, with the selection
    under `$layer`. A document's delivery adds the layer's identity there
    (`layer_metadata`), which a reader of the page's documents doesn't need. Each
    call makes a new copy of the layer's registry, sharing its entries."""
    return {
        **vocabulary.registry,
        "$layer": {"packages": list(record["packages"])},
    }


def layer_widgets(vocabulary: LayerVocabulary) -> list[str]:
    """The page-root-relative widget entry modules the layer of `vocabulary` serves."""
    return sorted(
        f"widgets/{name}"
        for name in vocabulary.widgets
        if re.fullmatch(r"lf-[^/]*\.js", name)
    )


class _Layers(Stamped):
    """Layers by selection, each kept beside what the selection resolves to (`_held`)."""


_shared = _Layers()


def _held(record: dict, page_dir: Path) -> tuple[tuple[Package, ...], dict]:
    """The packages the selection of `record` resolves to, and what is kept of the layer
    they compose, until the selection resolves to others.

    A selection of shared packages alone, the kernel's and the bundled and installed
    ones, is held for the process. One that includes a copy the page holds of a package
    it selects by path is a reading of that page, held in the page's memory
    (`page_memory`) beside the copy's stamp, since the page's next `page init` replaces
    the copy in place, and beside the kernel's package, since `forget_layers` drops
    that. A page's server holds that memory for its life
    (`page_listing_publisher.PageListingPublisher`)."""
    selected = tuple(record["packages"])
    roots = layer_roots(selected, page_dir)
    copies = tuple(file_stamp(root) for root in roots if root.is_relative_to(page_dir))
    layers = memo(page_dir, _Layers) if copies else _shared
    held = layers.of(selected, (kernel_package(), *roots, *copies))
    return once(held, "packages", lambda: read_layer(roots)), held


def forget_layers() -> None:
    """Drop every package, layer and vocabulary this process holds (`selected_layer`),
    and the Leaf it read itself to be (`running_leaf`), which a layer names as its
    producer (`runtime_selection.forget_tree`). What a page's memory keeps of its
    copies and their layer was kept beside the shared packages this drops (`_held`), so
    the page's next read reads and composes them again."""
    global _shared
    _shared = _Layers()
    bundled_packages.cache_clear()
    forget_packages()
    running_leaf.cache_clear()


def ships(root: Path) -> bool:
    """Whether Leaf ships layer input `root`, the kernel's or a bundled package's, whose
    files change only with Leaf itself. An installed package that takes a bundled one's
    name is the user's."""
    return root == ASSETS or root.parent == BUNDLED_PACKAGES


def layer_identity(packages: Sequence[Package]) -> str:
    """Identify what a layer composed from `packages` gives an open document to run, so
    a tab whose layer this no longer names reloads (`layer-registry.md`, "Layer
    identity"): each package's name, in order, and the files a browser receives of each
    one Leaf doesn't ship (`Package.browser_files`), an installed package's snapshot or
    a page's copy of a package, wherever either stands. One Leaf ships, the kernel's or
    a bundled package, adds its name alone, since a server names Leaf itself apart
    (`runtime_selection.ServingRuntime.identity`)."""
    return files_identity(
        {
            f"{index}:{package.name}": (
                b""
                if ships(package.root)
                else files_identity(package.browser_files).encode()
            )
            for index, package in enumerate(packages)
        }
    ).removeprefix("sha256:")[:16]


def files_identity(files: Mapping[str, bytes]) -> str:
    """Identify a set of named bytes, unambiguously across names and contents."""
    digest = hashlib.sha256()
    for name in sorted(files):
        encoded = name.encode()
        data = files[name]
        digest.update(len(encoded).to_bytes(4, "big"))
        digest.update(encoded)
        digest.update(len(data).to_bytes(8, "big"))
        digest.update(data)
    return f"sha256:{digest.hexdigest()}"


def payload_python_inputs(root: Path) -> list[Path]:
    """Code, schemas and dependencies a running Python process has loaded."""
    return [
        *sorted(path for path in (root / "src").rglob("*.py") if path.is_file()),
        *sorted(path for path in (root / "src").rglob("*.json") if path.is_file()),
        root / "browser/registry.json",
        root / "browser/runtime/kernel-registry.json",
        root / "pyproject.toml",
        root / "uv.lock",
    ]


def payload_server_inputs(root: Path) -> list[Path]:
    """The serving code, the browser runtime it serves (`runtime_selection`), and the
    dependency manifests an init must restart to adopt."""
    served = [
        read_package(root / "browser", (RUNTIME_ENTRY,), RUNTIME_DIRS),
        read_package(root / "dist/kernel", (RUNTIME_ENTRY,), ("runtime",)),
        read_package(root / "src/leaf/source", (), ("render-probes",)),
    ]
    return [
        *payload_python_inputs(root),
        *(package.root / path for package in served for path in package.files),
    ]


_COMMIT_NAME = re.compile(r"[0-9a-f]{7,40}")


def payload_provenance(*, include_path: bool = False, root: Path | None = None) -> dict:
    """Describe the Leaf payload that is running this command, when its source can.

    Beside the commit, one of two dates says how old the payload is: `committed`,
    the commit's committer date, where `.git` or GitHub's archive gives it; or
    `installed` otherwise. Both are ISO 8601 with an offset. Developer preparations
    can pass `root` to read another checkout through the same provenance rules.
    """
    source = Path(__file__) if root is None else root / "src/leaf/source/layer.py"
    root = state.PLUGIN_ROOT if root is None else root.resolve()
    provenance: dict = {"path": str(root)} if include_path else {}
    distribution = root / "leaf-distribution.json"
    if distribution.is_file():
        published = json.loads(distribution.read_text())
        provenance.update(published["producer"])
        return provenance
    # Git fills in `archived.txt` where Leaf comes from GitHub's archive. Any other
    # payload copied without `.git` (Claude Code's `<cache>/leaf/<sha>`,
    # Antigravity's `plugins/leaf`, or an extracted arm) dates itself by its module's
    # ctime, which moves even when a copy keeps mtimes. It doesn't invoke Git, which
    # would walk up into any enclosing repo. Where the directory name is a commit SHA,
    # as Claude Code names its cache entries, record that commit too.
    if not (root / ".git").exists():
        if source.is_file():
            commit, committed = source.with_name("archived.txt").read_text().split()
            if _COMMIT_NAME.fullmatch(commit):
                provenance.update(commit=commit[:12], committed=committed, dirty=False)
                return provenance
            installed = datetime.fromtimestamp(source.stat().st_ctime, UTC)
            provenance.update(
                dirty=False,
                installed=installed.astimezone().isoformat(timespec="seconds"),
            )
            if _COMMIT_NAME.fullmatch(root.name):
                provenance["commit"] = root.name
        return provenance

    # Reading provenance must leave the payload untouched. Optional locks suppress
    # index writes; disabling fsmonitor also prevents Git from starting a daemon
    # whose socket would make Codex refuse the installed plugin's hook fingerprint.
    git = ["git", "--no-optional-locks", "-c", "core.fsmonitor=false", "-C", str(root)]
    try:
        identity = subprocess.run(
            [*git, "rev-parse", "--show-toplevel", "--short=12", "HEAD"],
            capture_output=True,
            text=True,
            check=False,
        )
    except OSError:
        return provenance
    if identity.returncode != 0:
        return provenance
    lines = identity.stdout.splitlines()
    if len(lines) != 2 or Path(lines[0]).resolve() != root.resolve():
        return provenance
    provenance["commit"] = lines[1]
    provenance["committed"] = subprocess.run(
        [*git, "show", "--no-patch", "--format=%cI", "HEAD"],
        capture_output=True,
        text=True,
        check=True,
    ).stdout.strip()
    if (root / ".codex-marketplace-install.json").is_file():
        # Codex strips links such as `.agents/skills` and writes this marker into
        # its clone on install, which Git would otherwise report as dirty.
        provenance["dirty"] = False
        return provenance
    try:
        dirty = subprocess.run(
            [*git, "status", "--porcelain", "--untracked-files=all", "--", "."],
            capture_output=True,
            text=True,
            check=False,
        )
    except OSError:
        return provenance
    if dirty.returncode == 0:
        provenance["dirty"] = bool(dirty.stdout)
    return provenance


@cache
def running_leaf() -> dict:
    """`payload_provenance` read once for this process, by its first page server as
    that server is built (`http.page_app`): the Leaf whose code the process runs,
    however its checkout moves on afterwards."""
    return payload_provenance()


def other_serving_leaf(page_dir: Path) -> dict | None:
    """The Leaf the page's running server records (`payload_provenance`), where it is
    another Leaf than the one this process runs (`running_leaf`), or None where no
    server runs or this Leaf started it.

    A server keeps the runtime and layer it started with, so what this process checks
    may not be what the user's tab draws until the server restarts, as the session's
    next prompt restarts one an update left behind (`reconnect.to_move`). `leaf server
    start` restarts such a server under this Leaf (`hosting.start_page`), and `page
    check` notes it (`authored_checks.source.source_advice`)."""
    server = running_server(page_dir)
    if server is None:
        return None
    served = server["runtime"]
    return None if is_running_leaf(served) else served


def is_running_leaf(provenance: dict) -> bool:
    """Whether `provenance`, which another process recorded of itself
    (`payload_provenance`), is of the Leaf this process runs. Another Leaf is another
    install or checkout, this one at another commit (as after a commit or an update in
    place under Codex, Pi or Antigravity), or a non-git copy at another install
    timestamp. Uncommitted edits don't count, since the record can't say whether they
    changed after that process started."""
    current = running_leaf()
    here = {"path": str(state.PLUGIN_ROOT), "commit": current.get("commit")}
    if current.get("commit") is None and "installed" in current:
        here["installed"] = current["installed"]
    return all(provenance.get(key) == value for key, value in here.items())


def provenance_label(provenance: dict) -> str:
    """One line naming a payload's commit and date, as `payload_provenance` read it.

    `+` marks uncommitted changes, as About this page does.
    """
    commit = provenance.get("commit")
    if not commit:
        return (
            f"installed {provenance['installed']}"
            if "installed" in provenance
            else "unknown source"
        )
    label = commit + ("+" if provenance.get("dirty") else "")
    for kind in ("committed", "installed"):
        if kind in provenance:
            return f"{label}, {kind} {provenance[kind]}"
    return label


def compose_vocabulary(packages: Sequence[Package]) -> LayerVocabulary:
    """The vocabulary of the layer `packages` produce (`LayerVocabulary`).

    Its registry is merged and stamped but not validated. `page init` validated the
    selection, and every Leaf that serves, exports or checks the page validates it
    again when it composes the layer's files (`_composition`). A reader of the page
    doesn't validate it."""
    from leaf.source.registry.layer import merged_registry, stamp_composition

    return _vocabulary(packages, stamp_composition(merged_registry(packages)[0]))


def _vocabulary(packages: Sequence[Package], incoming: dict) -> LayerVocabulary:
    widgets = frozenset(
        path.removeprefix("widgets/")
        for package in packages
        for path in package.under("widgets")
    )
    return LayerVocabulary(
        incoming, widgets, composed_instructions(packages), tuple(packages)
    )


def compose_layer(
    packages: Sequence[Package], *, shipped: bool = True
) -> LayerComposition:
    """Validate and compose the complete layer `packages` produce: its vocabulary
    (`LayerVocabulary`) and every file it serves. `shipped` is `_check_modules`'s.

    The kernel's own runtime, `leaf.js` and its `runtime/` and `vendor/` files, is
    not part of it: the Leaf serving a page supplies that (`runtime_selection`), so
    the layer holds what packages add beside it, and the registry, theme and widgets
    every package contributes."""
    return _composition(packages, {}, shipped=shipped)


def _composition(
    packages: Sequence[Package], held: dict, *, shipped: bool
) -> LayerComposition:
    """Validate the registry even when a reader already holds the vocabulary.
    Use the held vocabulary if any, otherwise build it from this registry."""
    from leaf.source.registry.validation import incoming_registry

    incoming = incoming_registry(packages)
    vocabulary = once(held, "vocabulary", lambda: _vocabulary(packages, incoming))

    files = {}
    for package in packages:
        for directory in LAYER_DIRS:
            files |= {
                f"/{path}": each for path, each in package.under(directory).items()
            }
    _check_modules(packages, vocabulary, shipped)
    sheets = {f"/{name}": sheet for name, sheet in composed_sheets(packages).items()}
    files |= {path: sheet.text.encode() for path, sheet in sheets.items()}
    files["/icon.svg"] = packages[0].files["icon.svg"]
    return LayerComposition(vocabulary, files, sheets)


def _check_modules(
    packages: Sequence[Package], vocabulary: LayerVocabulary, shipped: bool
) -> None:
    """Refuse a package module that imports what no page would give it, and one named as
    a widget's that nothing loads, which reads every import in the package. `shipped`
    says whether to read the packages Leaf ships too: a page skips those, since Leaf's
    own suite checks them."""
    from leaf.source.resource_urls import (
        PUBLIC_MODULES,
        dependency_reference,
        javascript_imports,
        refuse_bare_import,
    )

    # One boundary holds whichever a page runs, the source modules or the compiled
    # kernel.
    source, compiled = runtime_packages()
    private_modules = {
        f"/{path}"
        for path in (*source.files, *compiled.files)
        if path.endswith(".js") and not path.startswith("vendor/")
    } - set(PUBLIC_MODULES)
    available = set(PUBLIC_MODULES) | {f"/{path}" for path in source.under("vendor")}
    imported = set()
    for package in packages[1:]:
        own = {
            f"/{path}": data
            for directory in LAYER_DIRS
            for path, data in package.under(directory).items()
        }
        # Each package may import from itself, earlier packages and the public kernel.
        available.update(own)
        if ships(package.root) and not shipped:
            # A page may replace a module that only Leaf's own package imports.
            imported.update(own)
            continue
        for path, data in own.items():
            if Path(path).suffix not in JAVASCRIPT_SUFFIXES:
                continue
            module = package.root / path.removeprefix("/")
            try:
                named = javascript_imports(data)
            except UnicodeDecodeError as error:
                raise artifact_error("script-not-utf8", module) from error
            for _, _, specifier in named:
                refuse_bare_import(specifier, path)
                dependency = dependency_reference(specifier, path, module=True)
                if dependency is None:
                    continue
                target = dependency[0]
                imported.add(target)
                if target in private_modules:
                    raise Refused(
                        f"{module} imports private kernel module {specifier!r}; "
                        "use /runtime/widget-api.js"
                    )
                if target not in available:
                    public = kernel_registry()["$public-modules"]
                    allowed = ", ".join(
                        [*public["paths"], *(f"{p}*.js" for p in public["prefixes"])]
                    )
                    raise Refused(
                        f"{module} imports {specifier!r}, which is not provided by "
                        f"this package, any earlier composed package, or the kernel "
                        f"(public modules: {allowed})"
                    )
    # A module named as a widget's is loaded because its tag is declared or because
    # another module imports it, as `lf-options.js` imports `lf-options-settled.js`.
    # One that neither holds for is a widget's module under the wrong name, a typo or
    # a tag renamed in the registry alone, and its widget would draw as plain markup
    # with nothing else to say so.
    loaded = set(vocabulary.registry[MODULES].values())
    unloaded = sorted(
        name
        for name in vocabulary.widgets
        if is_element_name(name.removesuffix(".js"))
        and name.endswith(".js")
        and f"widgets/{name}" not in loaded
        and f"/widgets/{name}" not in imported
    )
    if unloaded:
        raise Refused(
            "nothing loads these modules: no declared tag has the name and no module "
            "imports them. A widget's module is `widgets/<tag>.js`:\n"
            + "\n".join(f"  - widgets/{name}" for name in unloaded)
        )
