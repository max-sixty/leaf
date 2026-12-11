"""Run Leaf's canonical CSS and JS linter across repository files.

Bundled packages (`packages/*/`) run through the exact same option builders that
`leaf package check` runs on external author packages (`leaf.source.package_lint`).
Repository-only runtime allowlists, authored HTML style-block checks, and the git
file walk live here so installed `leaf` carries no dev-only machinery.
"""

from __future__ import annotations

import re
import subprocess
from pathlib import Path

import click

from leaf.base.findings import Finding
from leaf.source.css_lint import CssLintOptions, lint_css, shipped_motion_vars
from leaf.source.js_lint import JsLintOptions, lint_js
from leaf.source.layer import imported_sheets
from leaf.source.package_lint import (
    PackageLintContext,
    package_css_options,
    package_js_options,
    package_lint_context,
)
from leaf_dev import ROOT, ensure_typescript

_STYLE_TAG_RE = re.compile(r"<style[^>]*>([\s\S]*?)</style>", re.IGNORECASE)

# Runtime-internal owners allowed to call the low-level platform primitives directly.
_ALLOW_FOCUS = frozenset(
    {
        # The one placement, and the one handing on an arrival in progress.
        "browser/runtime/dom/focus.js",
        # The text field's own `focus()`, which the placement calls, hands on to the
        # editor its shadow tree holds.
        "browser/runtime/annotations/composing/text-field.js",
        # The shared CodeMirror adapter places its own native editor.
        "browser/runtime/annotations/editor-view.js",
        # A held release stands in for the browser's own press, so it focuses the target
        # as that press does, ringless; `dom/focus.js` reads it as the press's.
        "browser/runtime/annotations/preview.js",
        # A document whose runtime never started puts the user back in the control a
        # reload's handoff names, where no reader of their place runs.
        "browser/runtime/prepaint.js",
    }
)
_ALLOW_SCROLL_ASSIGN = frozenset(
    {
        # A carried node's offsets, kept in a record under their own names until its
        # replacement takes them.
        "browser/runtime/records/carry.js",
    }
)
_ALLOW_HISTORY = frozenset(
    {
        # Owns adding and renaming document history entries (`pushEntry`/`replaceEntry`).
        "browser/runtime/records/history.js",
        # Strips the one-time server auth token from the URL on initial boot.
        "browser/runtime/bootstrap.js",
    }
)
_ALLOW_RENDERING_GLOBALS = frozenset(
    {
        # Owns the frame-pass scheduler and size observer wrappers.
        "browser/runtime/lib/frame-pass.js",
        # Counts pending rendering callbacks for Leaf's settled reading.
        "browser/runtime/base/rendering.js",
        # Prepaint runs before the module graph, so it cannot call the scheduler.
        "browser/runtime/prepaint.js",
    }
)
_ALLOW_LAYOUT_CLASSES = frozenset(
    {
        # Measures the column geometry for the annotation margin overlay.
        "browser/runtime/annotations/annotation-overlay/margin-layout.js",
    }
)
_ALLOW_FOCUS_EVENTS: dict[str, frozenset[str]] = {
    # The owner of every focus event.
    "browser/runtime/dom/focus.js": frozenset({"focus", "blur", "focusin", "focusout"}),
    # Records the raw events of a session for the interaction log, the one exception
    # that is not one element's or one subtree's own question: it records events and
    # does not read the current location from them.
    "browser/runtime/transport/interaction-log.js": frozenset({"focusin", "focusout"}),
    # A reply row's own entry begins its composition; entering its shadow tree reaches
    # the row, and a move inside it is no new entry.
    "browser/runtime/records/thread/replies.js": frozenset({"focusin"}),
    # The text field's empty line hands focus that lands on it to the editor it builds
    # in its own shadow tree.
    "browser/runtime/annotations/composing/text-field.js": frozenset({"focusin"}),
}
_BROWSER_PAGE_SIDE_ENTRIES = (
    "base.css",
    "shadow.css",
    "styles/markup.css",
    "layouts.css",
    "state.css",
)


def _browser_page_side_sheets(root: Path) -> set[Path]:
    browser = root / "browser"
    out: set[Path] = set()
    for name in _BROWSER_PAGE_SIDE_ENTRIES:
        entry = browser / name
        if entry.is_file():
            out.add(entry.resolve())
            out.update(p.resolve() for p in imported_sheets(entry, browser))
    return out


def _authored_files(root: Path) -> list[Path]:
    """Every tracked or unignored file in the repo (skips generated gitignored outputs)."""
    result = subprocess.run(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"],
        cwd=root,
        capture_output=True,
        check=True,
    )
    out: list[Path] = []
    for raw in result.stdout.split(b"\0"):
        if not raw:
            continue
        p = root / raw.decode("utf-8", errors="replace")
        if p.is_file():
            out.append(p)
    return sorted(out)


def lint_repo_files(root: Path, paths: list[Path] | None = None) -> list[Finding]:
    """Run Leaf's canonical CSS and JS rules across repository files.

    When `paths` is omitted, checks every applicable tracked/unignored file in the
    repository. When `paths` is given (as from pre-commit), maps `.ts` sources under
    `browser/` and `packages/` to their 1:1 compiled `.js` outputs and checks only
    the targeted files.
    """
    root = root.resolve()
    ensure_typescript(root)
    browser_page_side = _browser_page_side_sheets(root)
    motion_vars = shipped_motion_vars()
    pkg_contexts: dict[str, PackageLintContext] = {}

    def pkg_ctx(name: str) -> PackageLintContext:
        if name not in pkg_contexts:
            pkg_contexts[name] = package_lint_context(root / "packages" / name)
        return pkg_contexts[name]

    if paths is None:
        targets = [
            p
            for p in _authored_files(root)
            if p.suffix in {".css", ".js", ".mjs", ".html"}
        ]
    else:
        seen: set[Path] = set()
        targets = []
        for raw in paths:
            p = (raw if raw.is_absolute() else root / raw).resolve()
            if not p.is_file():
                continue
            try:
                rel = p.relative_to(root).as_posix()
            except ValueError:
                continue
            if p.suffix == ".ts" and rel.startswith(("browser/", "packages/")):
                compiled = p.with_suffix(".js")
                if compiled.is_file():
                    p = compiled
            if p not in seen:
                seen.add(p)
                targets.append(p)

    findings: list[Finding] = []
    for path in targets:
        rel = path.relative_to(root).as_posix()
        parts = Path(rel).parts
        suffix = path.suffix

        if suffix == ".css":
            if rel.startswith("browser/styles/vendor/"):
                if path in browser_page_side:
                    findings.extend(
                        lint_css(
                            path.read_text(encoding="utf-8", errors="replace"),
                            rel,
                            CssLintOptions(
                                check_selector_subject_key=True,
                                only_rules=frozenset({"css-selector-subject-key"}),
                            ),
                        )
                    )
                continue
            if "vendor" in parts:
                continue
            if rel.startswith("browser/"):
                findings.extend(
                    lint_css(
                        path.read_text(encoding="utf-8", errors="replace"),
                        rel,
                        CssLintOptions(
                            disallow_media_width=rel == "browser/layouts.css",
                            is_layouts_css=rel == "browser/layouts.css",
                            is_elements_css=rel == "browser/elements.css",
                            check_selector_subject_key=path in browser_page_side,
                            motion_vars=motion_vars,
                        ),
                    )
                )
            elif rel.startswith("packages/") and len(parts) >= 3:
                pkg_name = parts[1]
                findings.extend(
                    lint_css(
                        path.read_text(encoding="utf-8", errors="replace"),
                        rel,
                        package_css_options(path, pkg_ctx(pkg_name)),
                    )
                )
            elif rel.startswith(("docs/", "examples/")):
                findings.extend(
                    lint_css(
                        path.read_text(encoding="utf-8", errors="replace"),
                        rel,
                        CssLintOptions(
                            only_rules=frozenset(
                                {"css-responsive-query", "css-no-defined-pseudo"}
                            ),
                        ),
                    )
                )

        elif suffix == ".html" and rel.startswith(("docs/", "examples/")):
            html = path.read_text(encoding="utf-8", errors="replace")
            for match in _STYLE_TAG_RE.finditer(html):
                prefix_lines = html.count("\n", 0, match.start(1))
                block_findings = lint_css(
                    match.group(1),
                    rel,
                    CssLintOptions(
                        only_rules=frozenset(
                            {"css-responsive-query", "css-no-defined-pseudo"}
                        )
                    ),
                )
                for f in block_findings:
                    findings.append(
                        f.but(values={"line": f.values["line"] + prefix_lines})
                    )

        elif suffix in {".js", ".mjs"}:
            if "vendor" in parts or rel.startswith(
                "evals/ui-review-detection/fixtures/"
            ):
                continue
            data = path.read_bytes()
            if rel.startswith("browser/"):
                findings.extend(
                    lint_js(
                        data,
                        rel,
                        JsLintOptions(
                            is_package=False,
                            allow_focus=rel in _ALLOW_FOCUS,
                            allow_scroll_assign=rel in _ALLOW_SCROLL_ASSIGN,
                            allow_history=rel in _ALLOW_HISTORY,
                            allow_rendering_globals=rel in _ALLOW_RENDERING_GLOBALS,
                            allow_layout_classes=rel in _ALLOW_LAYOUT_CLASSES,
                            allow_title_attr=rel == "browser/runtime/lib/controls.js",
                            is_control_faces=rel
                            == "browser/runtime/lib/control-faces.js",
                            allowed_focus_events=_ALLOW_FOCUS_EVENTS.get(
                                rel, frozenset()
                            ),
                        ),
                    )
                )
            elif rel.startswith("packages/") and len(parts) >= 3:
                pkg_name = parts[1]
                pkg_rel = "/".join(parts[2:])
                findings.extend(
                    lint_js(
                        data,
                        rel,
                        package_js_options(
                            pkg_rel, pkg_ctx(pkg_name), allow_title_attr=False
                        ),
                    )
                )
            elif ".page/widgets/" in rel and rel.startswith("examples/"):
                findings.extend(
                    lint_js(
                        data,
                        rel,
                        JsLintOptions(
                            only_rules=frozenset(
                                {"js-top-level-await", "js-children-spread"}
                            )
                        ),
                    )
                )
            else:
                findings.extend(
                    lint_js(
                        data,
                        rel,
                        JsLintOptions(only_rules=frozenset({"js-children-spread"})),
                    )
                )

    return findings


@click.command("lint")
@click.argument("paths", nargs=-1, type=click.Path(path_type=Path))
def lint(paths: tuple[Path, ...]) -> None:
    """Check repository CSS, JS, TS (via compiled JS), and authored HTML style blocks."""
    try:
        findings = lint_repo_files(ROOT, list(paths) if paths else None)
    except RuntimeError as error:
        raise click.ClickException(str(error)) from error
    if findings:
        for finding in findings:
            click.echo(f"[{finding.code}] {finding}", err=True)
        raise SystemExit(1)
