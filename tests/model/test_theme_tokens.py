"""Cross-file styling boundary and stale-doc contracts: examples and bundled packages
rely only on `$public-styling` in `browser/runtime/kernel-registry.json` (and kernel
idioms in `browser/registry.json`), every declared name is used by Leaf, documented
tokens stay in sync one-way, bundled widget packages read `--lf-paper` only to reset
`--lf-ground`, and no theme token is an unrestated alias. Single-file CSS token rules
live in `.config/eslint-css-rules.mjs`."""

import json
import re
from pathlib import Path

import tinycss2
from interact_support import shipped_sheets

from leaf.base.schema import ASSETS, BUNDLED_PACKAGES
from leaf.base.state import PLUGIN_ROOT, kernel_registry
from leaf.source.structure import authored_classes
from leaf.source.styles import css_block, css_stylesheet

NAME = re.compile(r"(?<![\w-])--[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?![\w-])")
CLASS = re.compile(r"(?<![\w/-])lf-[a-z0-9]+(?:-[a-z0-9]+)*(?![\w-])")
CODE_COMMENT = re.compile(r"/\*.*?\*/|(?<![:\"'`])//[^\n]*", re.S)
COMMENT = re.compile(r"/\*.*?\*/", re.S)
DECLARED = re.compile(
    r"(?<![\w-])(--[A-Za-z0-9_-]+)\s*:|@property\s+(--[A-Za-z0-9_-]+)"
)
PAPER_TOKEN = re.compile(r"(?<![\w-])--lf-paper(?![\w-])")
GROUND_PAPER_JS = re.compile(
    r"""
    ["']--lf-ground["']\s*:\s*["'`][^"'`;]*--lf-paper[^"'`;]*["'`]
    | \.setProperty\(\s*["']--lf-ground["']\s*,\s*["'`][^"'`;]*--lf-paper[^"'`;]*["'`]
    | (?<![\w-])--lf-ground\s*:\s*[^;{}"'`]*--lf-paper
    """,
    re.VERBOSE,
)


def sources(*roots: Path) -> list[Path]:
    """Each sheet and module under `roots`, vendored bundles and `.d.ts` aside."""
    return [
        path
        for root in roots
        for path in sorted(root.rglob("*"))
        if path.suffix in {".css", ".js", ".ts", ".py"}
        and "vendor" not in path.parts
        and not path.name.endswith(".d.ts")
    ]


def code(source: Path) -> str:
    """The names a sheet or module uses: its text, less comments."""
    text = source.read_text()
    return text if source.suffix == ".py" else CODE_COMMENT.sub("", text)


def declared(text: str) -> set[str]:
    return {a or b for a, b in DECLARED.findall(COMMENT.sub("", text))}


def leaf_names() -> tuple[set[str], set[str]]:
    """Leaf's own names: each `--lf-` property Leaf's kernel code names, and each `lf-`
    class a sheet of Leaf's styles. Any other a package names is the package's own."""
    kernel = sources(ASSETS, PLUGIN_ROOT / "src/leaf")
    properties = {
        name
        for source in kernel
        for name in NAME.findall(code(source))
        if name.startswith("--lf-")
    }
    classes = {
        name
        for sheet in kernel
        if sheet.suffix == ".css"
        for name in re.findall(rf"\.({CLASS.pattern})", code(sheet))
    }
    return properties, classes


def public_styling() -> tuple[set[str], set[str]]:
    """The `--lf-*` properties and non-idiom `lf-*` classes declared in
    `kernel-registry.json`'s `$public-styling`."""
    section = kernel_registry()["$public-styling"]
    return set(section["properties"]), set(section["classes"])


def idiom_classes() -> frozenset[str]:
    """The classes a kernel idiom lets a page write (`browser/registry.json`)."""
    return authored_classes(json.loads((ASSETS / "registry.json").read_text()))


def test_what_leaf_teaches_reads_only_public_styling():
    """An author learns Leaf's tokens from its examples, each widget's registry example
    and the packages' instructions, and copies what those read. Each `--lf-` property
    they read is one `$public-styling` declares, or one the page or package declares
    for itself, so nothing an author copies reaches into an internal name."""
    public_props, _ = public_styling()
    assert {"--lf-paper", "--lf-ink", "--lf-accent", "--lf-muted"} <= public_props, (
        "this reading has stopped finding $public-styling properties"
    )
    # MarkHost lets a widget publish --<tag>-* properties whose full names
    # depend on the page. A name the kernel uses still needs a public declaration.
    kernel_props, _ = leaf_names()
    widget_prefixes = []
    taught = {}
    examples = PLUGIN_ROOT / "examples"
    for path in sorted(examples.rglob("*")):
        if path.suffix in {".html", ".css", ".js"} and path.is_file():
            taught[path.relative_to(PLUGIN_ROOT)] = path.read_text()
    for root in (ASSETS, BUNDLED_PACKAGES):
        for path in sorted(root.rglob("registry.json")):
            entries = json.loads(path.read_text())
            if root == BUNDLED_PACKAGES:
                widget_prefixes.extend(
                    f"--{tag}-" for tag in entries if not tag.startswith("$")
                )
            taught[path.relative_to(PLUGIN_ROOT)] = "\n".join(
                str(entry.get(key, ""))
                for name, entry in entries.items()
                if not name.startswith("$")
                for key in ("example", "instructions", "description")
            )
        for path in sorted(root.rglob("instructions/*.md")):
            taught[path.relative_to(PLUGIN_ROOT)] = path.read_text()

    package_names = tuple(widget_prefixes)

    def own(where: Path, text: str) -> set[str]:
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
        for name in set(NAME.findall(text)) - public_props - own(where, text)
        if name.startswith("--lf-")
        and (name in kernel_props or not name.startswith(package_names))
    )
    assert not private, (
        "these teach a `--lf-` property not declared in $public-styling "
        "(browser/runtime/kernel-registry.json); use a public token or add it to "
        "$public-styling:\n  " + "\n  ".join(private)
    )


def test_a_bundled_package_names_only_public_styling():
    """A bundled package styles itself by the interface another author's package has
    (skills/leaf/SOUL.md, "Keep the foundation small and extensible"), so each of
    Leaf's styling names it leans on — in CSS, JS, or TS — is one `$public-styling`
    in `kernel-registry.json` declares, or a kernel idiom class in
    `browser/registry.json`."""
    properties, classes = leaf_names()
    assert {"--lf-ink", "--lf-top"} <= properties and {"lf-ui", "lf-rows"} <= classes, (
        "this reading has stopped finding Leaf's own names"
    )
    public_props, public_cls = public_styling()
    allowed_classes = public_cls | idiom_classes()
    leaned = [
        (source.relative_to(PLUGIN_ROOT), name)
        for source in sources(BUNDLED_PACKAGES)
        for name in (set(NAME.findall(code(source))) & properties)
        | (set(CLASS.findall(code(source))) & classes)
    ]
    assert len({name for _, name in leaned}) > 100, (
        "this reading has stopped finding what the packages read"
    )
    private = sorted(
        f"{where}: {name}"
        for where, name in leaned
        if name not in public_props and name not in allowed_classes
    )
    assert not private, (
        "these name a property or class of Leaf's not declared in $public-styling "
        "(browser/runtime/kernel-registry.json) or browser/registry.json idioms. The "
        "public interface stays small, so first take the name out of the package: move "
        "a token only this package reads into the package, or write the value from "
        "declared tokens or with a declared class or role. Add the name to "
        "$public-styling only where several packages read it, a theme chooses it, or "
        "it states a fact about the box that a sheet can't get another way:\n  "
        + "\n  ".join(private)
    )


def test_every_public_styling_name_is_used_by_leaf():
    """Every entry in `$public-styling` is actually used by Leaf (`browser/` or
    `src/leaf/`), and `$public-styling.classes` does not duplicate kernel idiom classes
    declared in `browser/registry.json`, so retired names do not rot in the contract."""
    properties, classes = leaf_names()
    public_props, public_cls = public_styling()
    unused_props = sorted(public_props - properties)
    unused_classes = sorted(public_cls - classes)
    duplicate_idioms = sorted(public_cls & idiom_classes())
    assert not unused_props, (
        f"$public-styling.properties lists properties Leaf never uses: {unused_props}"
    )
    assert not unused_classes, (
        f"$public-styling.classes lists classes no Leaf sheet styles: {unused_classes}"
    )
    assert not duplicate_idioms, (
        "$public-styling.classes duplicates browser/registry.json idioms: "
        f"{duplicate_idioms}"
    )


def test_every_token_a_reference_names_is_public():
    """One-way stale-doc check: every `--lf-` property named in `skills/leaf/SKILL.md`
    or `skills/leaf/references/*.md` is declared in `$public-styling.properties` (and
    therefore used by Leaf), so renamed or removed tokens do not linger in prose."""
    public_props, _ = public_styling()
    skill_docs = [
        PLUGIN_ROOT / "skills/leaf/SKILL.md",
        *sorted((PLUGIN_ROOT / "skills/leaf/references").glob("*.md")),
    ]
    documented = {
        name
        for path in skill_docs
        for name in NAME.findall(path.read_text())
        if name.startswith("--lf-")
    }
    assert {"--lf-paper", "--lf-ink", "--lf-accent", "--lf-muted"} <= documented, (
        "this reading has stopped finding tokens named in skills/leaf docs"
    )
    stale = sorted(documented - public_props)
    assert not stale, (
        f"the references name properties not in $public-styling.properties: {stale}"
    )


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


def direct_paper_reads(text: str, *, suffix: str) -> list[str]:
    """Every `--lf-paper` read outside a `--lf-ground` reset in CSS or JS/TS/Py source."""
    if suffix == ".css":
        reads: list[str] = []

        def walk(nodes):
            for node in nodes:
                if node.type == "declaration":
                    value = tinycss2.serialize(node.value).strip()
                    if PAPER_TOKEN.search(value) and node.name != "--lf-ground":
                        reads.append(f"{node.name}: {value}")
                elif (
                    node.type in {"qualified-rule", "at-rule"}
                    and node.content is not None
                ):
                    walk(css_block(node.content))

        walk(css_stylesheet(text))
        return reads

    stripped = text if suffix == ".py" else CODE_COMMENT.sub("", text)
    allowed = [m.span() for m in GROUND_PAPER_JS.finditer(stripped)]
    reads = []
    for match in PAPER_TOKEN.finditer(stripped):
        if any(start <= match.start() and match.end() <= end for start, end in allowed):
            continue
        line_start = stripped.rfind("\n", 0, match.start()) + 1
        line_end = stripped.find("\n", match.end())
        line = stripped[line_start : None if line_end == -1 else line_end].strip()
        reads.append(line)
    return reads


def test_direct_paper_reads_allows_ground_resets_and_rejects_direct_reads():
    """Unit test for `direct_paper_reads`: `--lf-ground` resets pass in CSS and JS/TS;
    direct fills, colour mixes, and other properties fail."""
    good_css = """
    @scope (lf-demo) {
      .canvas {
        --lf-ground: var(--lf-paper);
        background: var(--lf-ground);
      }
      .split::backdrop {
        --lf-ground: light-dark(var(--lf-field), var(--lf-paper));
        background: var(--lf-ground);
      }
      /* background: var(--lf-paper); */
    }
    """
    assert direct_paper_reads(good_css, suffix=".css") == []

    bad_css = """
    .frame { background: var(--lf-paper); }
    .mix { fill: color-mix(in srgb, var(--lf-ink) 12%, var(--lf-paper)); }
    .alias { --lf-bg: var(--lf-paper); }
    .modal::backdrop { background: var(--lf-paper); }
    """
    assert direct_paper_reads(bad_css, suffix=".css") == [
        "background: var(--lf-paper)",
        "fill: color-mix(in srgb, var(--lf-ink) 12%, var(--lf-paper))",
        "--lf-bg: var(--lf-paper)",
        "background: var(--lf-paper)",
    ]

    good_ts = """
    const theme = {
      ".cm-gutters": {
        "--lf-ground": "var(--lf-paper)",
        backgroundColor: "var(--lf-ground)",
      },
    };
    el.style.setProperty("--lf-ground", "var(--lf-paper)");
    const sheet = `.x { --lf-ground: var(--lf-paper); background: var(--lf-ground); }`;
    // backgroundColor: "var(--lf-paper)",
    """
    assert direct_paper_reads(good_ts, suffix=".ts") == []

    bad_ts = """
    const theme = { ".cm-gutters": { backgroundColor: "var(--lf-paper)" } };
    el.style.setProperty("--lf-bg", "var(--lf-paper)");
    const sheet = `.x { --lf-ground: var(--lf-card); background: var(--lf-paper); }`;
    """
    assert len(direct_paper_reads(bad_ts, suffix=".ts")) == 3


def test_bundled_widget_packages_read_paper_only_through_ground():
    """Bundled widget packages (outside theme files and vendor assets) paint against
    `--lf-ground`, never `--lf-paper` directly, so a widget placed inside a card,
    callout, or pane adapts to its host surface. A surface that intentionally resets to
    page paper does so by setting `--lf-ground: var(--lf-paper)` (or a `light-dark()`
    expression on `--lf-ground`) and painting `var(--lf-ground)`."""
    widget_sources = [
        source for source in sources(BUNDLED_PACKAGES) if source.name != "theme.css"
    ]
    ground_resets = {
        source.relative_to(PLUGIN_ROOT).as_posix()
        for source in widget_sources
        if PAPER_TOKEN.search(code(source))
    }
    assert {
        "packages/default/styles/sample.css",
        "packages/file-editor/defaults.css",
        "packages/file-editor/widgets/editor.ts",
        "packages/playground/defaults.css",
    } <= ground_resets, (
        "this reading has stopped finding bundled package `--lf-ground` resets"
    )
    direct = sorted(
        f"{source.relative_to(PLUGIN_ROOT)}: {read}"
        for source in widget_sources
        for read in direct_paper_reads(source.read_text(), suffix=source.suffix)
    )
    assert not direct, (
        "bundled widget packages read `--lf-paper` only as the value of `--lf-ground` "
        "(`--lf-ground: var(--lf-paper); background: var(--lf-ground)`):\n  "
        + "\n  ".join(direct)
    )
