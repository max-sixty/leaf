"""Leaf's developer tooling: what the suite and the eval harnesses share, and the
`leaf-dev` commands (`cli.py`).

Nothing here ships to a harness's environment: the package is a workspace member only
the root dev group installs (`dev/pyproject.toml`).
"""

import os
import subprocess
import sys
from pathlib import Path

# The checkout this package was installed from.
ROOT = Path(__file__).resolve().parents[2]
# Children of this environment reuse its interpreter; another checkout uses its launcher.
LEAF_COMMAND = (sys.executable, "-m", "leaf")


def _typescript(script: Path, *args: str, cwd: Path | None = None) -> None:
    result = subprocess.run(
        ["node", str(script), *args],
        cwd=cwd,
        capture_output=True,
        text=True,
    )
    if result.returncode:
        detail = (result.stderr or result.stdout).strip()
        flags = f" {' '.join(args[:1])}" if args else ""
        raise RuntimeError(detail or f"node build/typescript.mjs{flags} failed")


def compile_typescript(root: Path = ROOT) -> None:
    """Compile changed TypeScript modules in `root` to their sibling `.js` files."""
    script = root / "build" / "typescript.mjs"
    if script.is_file():
        _typescript(script, cwd=root)


def check_typescript(root: Path = ROOT) -> None:
    """Refuse a tree, this checkout or a copy of it such as an arm's plugin payload,
    whose compiled `.js` outputs are stale, missing or diverged, as this checkout's
    build judges them."""
    _typescript(ROOT / "build" / "typescript.mjs", "--check", str(root))


def ensure_typescript(root: Path = ROOT) -> None:
    """Compile any missing or out-of-date TypeScript outputs in `root` and remove
    orphans, refusing if a differing `.js` was hand-edited or lacks the compiled
    banner."""
    _typescript(ROOT / "build" / "typescript.mjs", "--ensure", str(root))


def typescript_modules(root: Path = ROOT) -> list[Path]:
    """Every TypeScript source module `build/typescript.mjs` compiles in `root`."""
    script = root / "build" / "typescript.mjs"
    if not script.is_file():
        return []
    result = subprocess.run(
        ["node", str(script), "--list"],
        cwd=root,
        capture_output=True,
        text=True,
    )
    if result.returncode:
        detail = (result.stderr or result.stdout).strip()
        raise RuntimeError(detail or "node build/typescript.mjs --list failed")
    return [(root / line).resolve() for line in result.stdout.splitlines() if line]


def state_home() -> Path:
    """$XDG_STATE_HOME/leaf-dev (~/.local/state/leaf-dev/): what the tooling keeps
    outside any checkout, because it accumulates across worktrees or because an agent
    reads its paths, which inside a checkout would name the branch."""
    state = os.environ.get("XDG_STATE_HOME") or Path.home() / ".local" / "state"
    return Path(state) / "leaf-dev"


def declared_records() -> dict:
    """Every `state.Record` by its kind, read once each module of `leaf` and
    `leaf_website` that could declare one is imported. The Data structures page
    (`docs.py`) and the browser build's protocol check (`contract-types.mjs`) both
    read them here. It lives in this package because only the dev group installs
    `leaf_website`."""
    import importlib
    import pkgutil

    import leaf
    import leaf_website
    from leaf.base.state import RECORDS

    for package in (leaf, leaf_website):
        for module in pkgutil.walk_packages(package.__path__, f"{package.__name__}."):
            if not module.name.endswith(".__main__"):
                importlib.import_module(module.name)
    return dict(sorted(RECORDS.items()))
