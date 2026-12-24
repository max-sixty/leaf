"""Canonical package linting over Leaf's CSS and JS contract rules.

`leaf package check` (external and bundled packages), `leaf page check` (local packages
copied into a page and page-local `page/widgets/*.js` modules), and repository checks
(`leaf-dev lint`) share the option builders and `lint_package` defined here so bundled
and author packages pass the exact same contract gate. Leaf-internal design-system and
runtime-architecture rules stay in ESLint (`.config/eslint-*-rules.mjs`).
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from leaf.base.findings import Finding
from leaf.source.css_lint import (
    CssLintOptions,
    lint_css,
    motion_vars_from_css,
    shipped_motion_vars,
)
from leaf.source.js_lint import JsLintOptions, lint_js
from leaf.source.layer import selected_vocabulary
from leaf.source.package import Package
from leaf.source.registry.contract import RegistryError, package_declarations
from leaf.source.registry.storage import layer_record
from leaf.source.styles import css_drops

PACKAGE_PAGE_SIDE_ENTRIES = ("defaults.css", "widget-shadow.css", "theme.css")


@dataclass(frozen=True, slots=True)
class PackageLintContext:
    """The sheets of each role by their path in the package, motion variables, and
    registry facts for one package."""

    page_side: set[str]
    shadow_sheets: set[str]
    chrome_sheets: set[str]
    motion_vars: frozenset[str]
    bound_end: frozenset[str]


def package_lint_context(package: Package) -> PackageLintContext:
    """Collect the sheet roles, motion vars, and `bound: "end"` tags of `package`."""
    css_texts = [
        data.decode("utf-8", errors="replace")
        for path, data in sorted(package.files.items())
        if path.endswith(".css") and "vendor" not in Path(path).parts
    ]
    return PackageLintContext(
        page_side=package.sheets(*PACKAGE_PAGE_SIDE_ENTRIES),
        shadow_sheets=package.sheets("widget-shadow.css"),
        chrome_sheets=package.sheets("chrome.css"),
        # Only a sheet's rules read these, and a page's own `page/` holds none.
        motion_vars=motion_vars_from_css(css_texts, shipped_motion_vars())
        if css_texts
        else frozenset(),
        bound_end=frozenset(
            tag
            for tag, entry in package_declarations(package).items()
            if not tag.startswith("$") and entry.get("bound") == "end"
        ),
    )


def package_css_options(rel: str, ctx: PackageLintContext) -> CssLintOptions:
    """Canonical CSS lint options for one file inside a package."""
    # `chrome.css` (and sheets it imports) restyles Leaf's chrome surfaces, which stand
    # outside a widget container and may query viewport media (`browser/AGENTS.md`).
    is_chrome = rel in ctx.chrome_sheets
    return CssLintOptions(
        disallow_media_width=not is_chrome,
        is_package=True,
        check_selector_subject_key=rel in ctx.page_side,
        check_widget_shadow_scoped=rel in ctx.shadow_sheets,
        motion_vars=ctx.motion_vars,
    )


def package_js_options(rel: str, ctx: PackageLintContext) -> JsLintOptions:
    """Canonical JS lint options for one module inside a package."""
    parts = Path(rel).parts
    is_bound_end = (
        len(parts) >= 2 and parts[0] == "widgets" and Path(rel).stem in ctx.bound_end
    )
    return JsLintOptions(
        is_package=True,
        is_bound_end_widget=is_bound_end,
    )


def lint_package(package: Package) -> list[Finding]:
    """Lint every CSS and JS file belonging to `package` (excluding `vendor/`)."""
    ctx = package_lint_context(package)
    findings: list[Finding] = []
    for rel, data in sorted(package.files.items()):
        if "vendor" in Path(rel).parts:
            continue
        label = str(package.root / rel)
        if rel.endswith(".css"):
            css = data.decode("utf-8", errors="replace")
            findings.extend(css_drops(css, label))
            findings.extend(lint_css(css, label, package_css_options(rel, ctx)))
        elif rel.endswith(".js"):
            findings.extend(lint_js(data, label, package_js_options(rel, ctx)))
    return findings


def local_packages(page_dir: Path) -> list[Package]:
    """The copies `page_dir` holds of the packages it selects by path.

    Returns `[]` when the layer record names a package that is gone or whose registry
    can't be read, so callers
    outside `check_page` (such as eval graders) can inspect unvalidated pages safely."""
    record = layer_record(page_dir)
    if record is None:
        return []
    try:
        packages = selected_vocabulary(record, page_dir).packages
    except RegistryError:
        return []
    return [package for package in packages if package.root.is_relative_to(page_dir)]


def lint_page_packages(page_dir: Path) -> list[Finding]:
    """Lint local packages copied into `page_dir` and page-local `page/widgets/*.js`
    modules, leaving ordinary authored page scripts and styles outside `widgets/`
    untouched (`skills/leaf/SOUL.md`, "Primitives, not a template")."""
    findings: list[Finding] = []
    for package in local_packages(page_dir):
        findings.extend(lint_package(package))
    root = page_dir / "page"
    own = [root / "registry.json", *(root / "widgets").rglob("*.js")]
    files = {
        path.relative_to(root).as_posix(): path.read_bytes()
        for path in own
        if path.is_file()
    }
    return [*findings, *lint_package(Package(root, files))]
