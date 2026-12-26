"""Leaf's developer tooling: what the suite and the eval harnesses share, and the
`leaf-dev` commands (`cli.py`).

Nothing here ships to a harness's environment: the package is a workspace member only
the root dev group installs (`dev/pyproject.toml`).
"""

import json
import os
import subprocess
import sys
from dataclasses import dataclass
from functools import cache
from pathlib import Path

# The checkout this package was installed from.
ROOT = Path(__file__).resolve().parents[2]
# Children of this environment reuse its interpreter; another checkout uses its launcher.
LEAF_COMMAND = (sys.executable, "-m", "leaf")
# The TypeScript build every helper below runs: this checkout's, whose dependencies
# its `node_modules` holds, unless the `leaf-dev` that started this process handed
# down its own. A preview worker runs another checkout's `leaf_dev`, which may have
# no `node_modules` of its own, such as a plugin payload copy.
TYPESCRIPT_BUILD = Path(
    os.environ.get("LEAF_TYPESCRIPT_BUILD") or ROOT / "build" / "typescript.mjs"
)


def _typescript(*args: str) -> str:
    """Run `TYPESCRIPT_BUILD`, so it works on a `root` that has no `node_modules`."""
    result = subprocess.run(
        ["node", str(TYPESCRIPT_BUILD), *args],
        capture_output=True,
        text=True,
    )
    if result.returncode:
        detail = (result.stderr or result.stdout).strip()
        flags = f" {args[0]}" if args[0].startswith("--") else ""
        raise RuntimeError(detail or f"node build/typescript.mjs{flags} failed")
    return result.stdout


def compile_typescript(root: Path = ROOT) -> None:
    """Compile changed TypeScript modules in `root` to their sibling `.js` files."""
    if (root / "build" / "typescript.mjs").is_file():
        _typescript(str(root))


def check_typescript(root: Path = ROOT) -> None:
    """Refuse a tree, this checkout or a copy of it such as an arm's plugin payload,
    whose compiled `.js` outputs are stale, missing or diverged, as this checkout's
    build judges them."""
    _typescript("--check", str(root))


def ensure_typescript(root: Path = ROOT) -> None:
    """Compile any missing or out-of-date TypeScript outputs in `root` and remove
    orphans, refusing if a differing `.js` was hand-edited or lacks the compiled
    banner."""
    _typescript("--ensure", str(root))


def typescript_modules(root: Path = ROOT) -> list[Path]:
    """Every TypeScript source module `build/typescript.mjs` compiles in `root`."""
    if not (root / "build" / "typescript.mjs").is_file():
        return []
    listing = _typescript("--list", str(root))
    return [(root / line).resolve() for line in listing.splitlines() if line]


def state_home() -> Path:
    """$XDG_STATE_HOME/leaf-dev (~/.local/state/leaf-dev/): what the tooling keeps
    outside any checkout, because it accumulates across worktrees or because an agent
    reads its paths, which inside a checkout would name the branch."""
    state = os.environ.get("XDG_STATE_HOME") or Path.home() / ".local" / "state"
    return Path(state) / "leaf-dev"


@dataclass(frozen=True, slots=True)
class DeclaredRecord:
    """One numbered record declared in `server/`, read from `build/browser/server-schemas.mjs`."""

    since: int
    schema: dict


@cache
def declared_records() -> dict[str, DeclaredRecord]:
    """Every numbered record by its kind, read from `build/browser/server-schemas.mjs`.
    The Data structures page (`docs.py`) reads them here."""
    from leaf_dev.page_io import bun_command

    result = subprocess.run(
        [*bun_command(ROOT), str(ROOT / "build" / "browser" / "server-schemas.mjs")],
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode != 0:
        detail = (result.stderr or result.stdout).strip()
        raise RuntimeError(f"build/browser/server-schemas.mjs failed: {detail}")
    records = json.loads(result.stdout)["records"]
    return {
        kind: DeclaredRecord(since=int(entry["since"]), schema=entry["schema"])
        for kind, entry in sorted(records.items())
    }
