"""Run Leaf's canonical CSS and JS linter across repository files.

Delegates to `dev/leaf_dev/commands/lint.mjs` on Bun so repository checks
(`leaf-dev lint`) and `leaf package check` execute the exact same canonical
TypeScript linters (`server/source/{css-lint,js-lint,package-lint}.ts`).
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import click

from leaf_dev import ROOT, ensure_typescript

_LINT_SCRIPT = Path(__file__).with_name("lint.mjs")


def _find_bun() -> str:
    path = f"{os.environ.get('PATH', '')}{os.pathsep}{Path.home() / '.bun/bin'}"
    bun = shutil.which("bun", path=path)
    if bun is None:
        raise click.ClickException("leaf-dev lint needs bun on PATH or in ~/.bun/bin")
    return bun


@click.command("lint")
@click.argument("paths", nargs=-1, type=click.Path(path_type=Path))
def lint(paths: tuple[Path, ...]) -> None:
    """Check repository CSS, JS, TS (via compiled JS), and authored HTML style blocks."""
    try:
        ensure_typescript(ROOT)
    except RuntimeError as error:
        raise click.ClickException(str(error)) from error
    completed = subprocess.run(
        [_find_bun(), str(_LINT_SCRIPT), *(str(p) for p in paths)],
        cwd=ROOT,
        check=False,
    )
    if completed.returncode != 0:
        raise SystemExit(completed.returncode)
