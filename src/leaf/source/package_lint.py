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
from leaf.base.refusals import Refused
from leaf.source.css_lint import (
    CssLintOptions,
    lint_css,
    motion_vars_from_css,
    shipped_motion_vars,
)
from leaf.source.js_lint import JsLintOptions, lint_js
from leaf.source.layer import imported_sheets, layer_inputs, package_files
from leaf.source.registry.contract import read_registry_declarations
from leaf.source.registry.storage import layer_record

PACKAGE_PAGE_SIDE_ENTRIES = ("defaults.css", "widget-shadow.css", "theme.css")


@dataclass(frozen=True, slots=True)
class PackageLintContext:
    """Resolved sheet sets, motion variables, and registry facts for one package."""

    page_side: frozenset[Path]
    shadow_sheets: frozenset[Path]
    chrome_sheets: frozenset[Path]
    motion_vars: frozenset[str]
    bound_end: frozenset[str]


def _sheet_tree(entry: Path, root: Path) -> set[Path]:
    if not entry.is_file():
        return set()
    return {entry.resolve(), *(p.resolve() for p in imported_sheets(entry, root))}


def package_lint_context(
    package: Path,
    *,
    files: dict[str, bytes] | None = None,
) -> PackageLintContext:
    """Collect the sheet roles, motion vars, and `bound: "end"` tags of `package`."""
    package = package.resolve()
    registry = read_registry_declarations(package / "registry.json") or {}
    if files is None:
        files = package_files(package)

    page_side: set[Path] = set()
    for name in PACKAGE_PAGE_SIDE_ENTRIES:
        page_side.update(_sheet_tree(package / name, package))
    shadow_sheets = _sheet_tree(package / "widget-shadow.css", package)
    chrome_sheets = _sheet_tree(package / "chrome.css", package)

    css_texts = [
        data.decode("utf-8", errors="replace")
        for rel, data in sorted(files.items())
        if rel.endswith(".css") and "vendor" not in Path(rel).parts
    ]
    motion_vars = motion_vars_from_css(css_texts, shipped_motion_vars())
    bound_end = frozenset(
        tag
        for tag, entry in registry.items()
        if not tag.startswith("$")
        and isinstance(entry, dict)
        and entry.get("bound") == "end"
    )
    return PackageLintContext(
        page_side=frozenset(page_side),
        shadow_sheets=frozenset(shadow_sheets),
        chrome_sheets=frozenset(chrome_sheets),
        motion_vars=motion_vars,
        bound_end=bound_end,
    )


def package_css_options(full: Path, ctx: PackageLintContext) -> CssLintOptions:
    """Canonical CSS lint options for one file inside a package."""
    # `chrome.css` (and sheets it imports) restyles Leaf's chrome surfaces, which stand
    # outside a widget container and may query viewport media (`browser/AGENTS.md`).
    is_chrome = full in ctx.chrome_sheets
    return CssLintOptions(
        disallow_media_width=not is_chrome,
        is_package=True,
        check_selector_subject_key=full in ctx.page_side,
        check_widget_shadow_scoped=full in ctx.shadow_sheets,
        motion_vars=ctx.motion_vars,
    )


def package_js_options(
    rel: str, ctx: PackageLintContext, *, allow_title_attr: bool = True
) -> JsLintOptions:
    """Canonical JS lint options for one module inside a package.

    Third-party and page-local packages default to `allow_title_attr=True` so Leaf does
    not police native HTML `title` attributes (`AGENTS.md`, "Leaf's role"); repo lint
    (`dev/leaf_dev/commands/lint.py`) passes `allow_title_attr=False` for Leaf's own
    bundled packages."""
    parts = Path(rel).parts
    is_bound_end = (
        len(parts) >= 2 and parts[0] == "widgets" and Path(rel).stem in ctx.bound_end
    )
    return JsLintOptions(
        is_package=True,
        is_bound_end_widget=is_bound_end,
        allow_title_attr=allow_title_attr,
    )


def lint_package(
    package: Path,
    *,
    label_prefix: str | None = None,
) -> list[Finding]:
    """Lint every CSS and JS file belonging to `package` (excluding `vendor/`)."""
    package = package.resolve()
    files = package_files(package)
    ctx = package_lint_context(package, files=files)
    findings: list[Finding] = []
    for rel, data in sorted(files.items()):
        if "vendor" in Path(rel).parts:
            continue
        full = (package / rel).resolve()
        label = (
            f"{label_prefix}/{rel}" if label_prefix is not None else str(package / rel)
        )
        if rel.endswith(".css"):
            findings.extend(
                lint_css(
                    data.decode("utf-8", errors="replace"),
                    label,
                    package_css_options(full, ctx),
                )
            )
        elif rel.endswith(".js"):
            findings.extend(lint_js(data, label, package_js_options(rel, ctx)))
    return findings


def local_package_dirs(page_dir: Path) -> list[Path]:
    """Selected local package copies stored inside `page_dir`.

    Returns `[]` when the layer record names an unavailable package, so callers
    outside `check_page` (such as eval graders) can inspect unvalidated pages safely."""
    record = layer_record(page_dir)
    if record is None:
        return []
    resolved_page = page_dir.resolve()
    try:
        inputs = layer_inputs(tuple(record["packages"]), resolved_page)
    except Refused:
        return []
    return [
        root for root in inputs if root.is_relative_to(resolved_page) and root.is_dir()
    ]


def lint_page_packages(page_dir: Path) -> list[Finding]:
    """Lint local packages copied into `page_dir` and page-local `page/widgets/*.js`
    modules, leaving ordinary authored page scripts and styles outside `widgets/`
    untouched (`AGENTS.md`, "Leaf's role")."""
    findings: list[Finding] = []
    for root in local_package_dirs(page_dir):
        findings.extend(lint_package(root))
    page_root = page_dir / "page"
    widgets_dir = page_root / "widgets"
    if widgets_dir.is_dir():
        ctx = package_lint_context(page_root, files={})
        for js_path in sorted(widgets_dir.rglob("*.js")):
            if not js_path.is_file():
                continue
            rel = js_path.relative_to(page_root).as_posix()
            findings.extend(
                lint_js(
                    js_path.read_bytes(), str(js_path), package_js_options(rel, ctx)
                )
            )
    return findings
