"""Cross-file styling boundary and stale-doc contracts: taught examples read only
declared theme tokens (`browser/styles/tokens.css`), packages and examples do not reach
into private chrome/runtime styling, documented tokens are used, and no theme token is
an unrestated alias. Single-file CSS token rules live in `.config/eslint-css-rules.mjs`."""

import json
import re
from pathlib import Path

from interact_support import shipped_sheets

from leaf.base.schema import ASSETS, BUNDLED_PACKAGES
from leaf.base.state import PLUGIN_ROOT
from leaf.source.structure import authored_classes

NAME = re.compile(r"(?<![\w-])--[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?![\w-])")
CLASS = re.compile(r"(?<![\w/-])lf-[a-z0-9]+(?:-[a-z0-9]+)*(?![\w-])")
CODE_COMMENT = re.compile(r"/\*.*?\*/|(?<![:\"'`])//[^\n]*", re.S)
COMMENT = re.compile(r"/\*.*?\*/", re.S)
DECLARED = re.compile(
    r"(?<![\w-])(--[A-Za-z0-9_-]+)\s*:|@property\s+(--[A-Za-z0-9_-]+)"
)
IMPORT = re.compile(r'@import\s+(?:url\(\s*)?["\']([^"\']+)["\']\s*\)?[^;]*;')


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


def imported_closure(entries: list[Path]) -> set[Path]:
    """Every stylesheet reachable via `@import` from `entries`."""
    seen: set[Path] = set()
    queue = [entry.resolve() for entry in entries]
    while queue:
        current = queue.pop(0)
        if current in seen or not current.is_file():
            continue
        seen.add(current)
        for match in IMPORT.finditer(COMMENT.sub("", current.read_text())):
            queue.append((current.parent / match.group(1)).resolve())
    return seen


def test_what_leaf_teaches_reads_only_theme_tokens():
    """An author learns Leaf's tokens from its examples, each widget's registry example
    and the packages' instructions, and copies what those read. Each `--lf-` property
    they read is one `browser/styles/tokens.css` declares, or one the page or package
    declares for itself, so nothing an author copies reaches into an internal name."""
    tokens = {
        name
        for name in declared((ASSETS / "styles/tokens.css").read_text())
        if name.startswith("--lf-")
    }
    assert {"--lf-paper", "--lf-ink", "--lf-accent", "--lf-muted"} <= tokens, (
        "this reading has stopped finding tokens.css's declarations"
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
        for name in set(NAME.findall(text)) - tokens - own(where, text)
        if name.startswith("--lf-")
    )
    assert not private, (
        "these teach a `--lf-` property not declared in browser/styles/tokens.css; "
        "use a theme token or declare the property in tokens.css:\n  "
        + "\n  ".join(private)
    )


def test_packages_and_examples_do_not_reach_into_private_chrome_or_runtime_styling():
    """Bundled packages and examples compose with Leaf's public document/widget sheets
    and theme tokens, never reaching into private runtime chrome sheets (`chrome.css`,
    `floating-panel.css`, `chrome-guard.css`, `annotation-chrome.css`,
    `annotation-theme.css`) or runtime-internal custom properties."""
    chrome_sheets = imported_closure(
        [
            ASSETS / "runtime/chrome.css",
            *sorted((ASSETS / "runtime/annotations").rglob("*.css")),
        ]
    )
    browser_sheets = {
        path.resolve() for path in ASSETS.rglob("*.css") if "vendor" not in path.parts
    }
    public_sheets = browser_sheets - chrome_sheets
    public_props = {
        name
        for sheet in public_sheets
        for name in NAME.findall(code(sheet))
        if name.startswith("--lf-")
    }
    public_classes = {
        name
        for sheet in public_sheets
        for name in re.findall(rf"\.({CLASS.pattern})", code(sheet))
    } | authored_classes(json.loads((ASSETS / "registry.json").read_text()))

    runtime_scripts = [
        path for path in sources(ASSETS / "runtime") if path.suffix in {".js", ".ts"}
    ]
    private_props = (
        {
            name
            for sheet in chrome_sheets
            for name in NAME.findall(code(sheet))
            if name.startswith("--lf-")
        }
        | {
            name
            for script in runtime_scripts
            for name in NAME.findall(code(script))
            if name.startswith("--lf-")
        }
    ) - public_props
    private_classes = {
        name
        for sheet in chrome_sheets
        for name in re.findall(rf"\.({CLASS.pattern})", code(sheet))
    } - public_classes

    assert {"--lf-beacon-head", "--lf-comment-box-h", "--lf-preview-room"} <= (
        private_props
    ), "this reading has stopped finding private chrome/runtime properties"
    assert {"lf-fp-view", "lf-change-card", "lf-margin-cluster"} <= private_classes, (
        "this reading has stopped finding private chrome classes"
    )

    leaked: list[str] = []
    for source in sources(BUNDLED_PACKAGES):
        rel = source.relative_to(PLUGIN_ROOT)
        text = code(source)
        for name in sorted(set(NAME.findall(text)) & private_props):
            leaked.append(f"{rel}: {name}")
        if source.suffix == ".css":
            for name in sorted(
                set(re.findall(rf"\.({CLASS.pattern})", text)) & private_classes
            ):
                leaked.append(f"{rel}: .{name}")

    examples = PLUGIN_ROOT / "examples"
    for path in sorted(examples.rglob("*")):
        if path.suffix not in {".html", ".css", ".js"} or not path.is_file():
            continue
        rel = path.relative_to(PLUGIN_ROOT)
        text = code(path)
        for name in sorted(set(NAME.findall(text)) & private_props):
            leaked.append(f"{rel}: {name}")
        for name in sorted(set(CLASS.findall(text)) & private_classes):
            leaked.append(f"{rel}: .{name}")

    assert not leaked, (
        "bundled packages and examples may not reference private chrome/runtime "
        "properties or classes; use tokens.css or public document/widget classes:\n  "
        + "\n  ".join(leaked)
    )


def test_every_token_a_reference_names_is_one_leaf_uses():
    """One-way stale-doc check: every `--lf-` property named in `skills/leaf/SKILL.md`
    or `skills/leaf/references/*.md` is one Leaf's own code actually uses, so renamed
    or removed tokens do not linger in shipped instructions."""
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
    used = {
        name
        for source in sources(ASSETS, BUNDLED_PACKAGES, PLUGIN_ROOT / "src/leaf")
        for name in NAME.findall(code(source))
    }
    unused = sorted(documented - used)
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
