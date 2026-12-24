"""Local package discovery and one-way handoff to the canonical TypeScript linter."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

from leaf.base.findings import Finding
from leaf.base.state import launcher
from leaf.source.layer import selected_vocabulary
from leaf.source.package import Package
from leaf.source.registry.contract import RegistryError
from leaf.source.registry.storage import layer_record


def local_packages(page_dir: Path) -> list[Package]:
    """The copies `page_dir` holds of the packages it selects by path.

    Returns `[]` when the layer record names a package that is gone or whose
    registry can't be read, so callers outside `check_page` (such as eval
    graders) can inspect unvalidated pages safely."""
    record = layer_record(page_dir)
    if record is None:
        return []
    try:
        packages = selected_vocabulary(record, page_dir).packages
    except RegistryError:
        return []
    return [package for package in packages if package.root.is_relative_to(page_dir)]


def lint_page_packages(page_dir: Path) -> list[Finding]:
    """Lint local packages copied into `page_dir` and page-local
    `page/widgets/*.js` modules, leaving ordinary authored page scripts and
    styles outside `widgets/` untouched (`skills/leaf/SOUL.md`, "Primitives, not
    a template")."""
    if not local_packages(page_dir) and not (page_dir / "page" / "widgets").is_dir():
        return []
    completed = subprocess.run(
        [str(launcher()), "page", "_lint-packages", str(page_dir)],
        capture_output=True,
        text=True,
        check=False,
    )
    if completed.returncode != 0 or not completed.stdout.strip():
        raise RuntimeError(
            f"leaf page _lint-packages failed (exit {completed.returncode}): "
            f"{completed.stderr or completed.stdout}"
        )
    return [
        Finding.loads(item) for item in json.loads(completed.stdout).get("findings", [])
    ]
