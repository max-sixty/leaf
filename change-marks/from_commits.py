"""Build a folder of page directories for `count.py` from two commits of this repository.

    uv run python change-marks/from_commits.py OLD NEW FOLDER

Each page of `examples/` and `docs/` whose HTML differs between OLD and NEW becomes a page
directory with a revision of each, both checked by this checkout's Leaf.
"""

import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from leaf.records.revisioning import activate_source
from leaf_dev import ROOT
from leaf_dev.page_fixtures import authored_markup, leaf_in_process, prepare_page, read_fixture


def tree(commit: str, to: Path) -> Path:
    to.mkdir()
    subprocess.run(
        ["git", "-C", str(ROOT), "--work-tree", str(to), "checkout", commit, "--", "."],
        check=True,
        env={**os.environ, "GIT_INDEX_FILE": str(to.with_suffix(".index"))},
    )
    return to


def build(page: Path, before: Path, after: Path) -> None:
    prepare_page(page, read_fixture(before), leaf_in_process, seed_log=False)
    later = read_fixture(after)
    if later.page_files is not None:
        shutil.copytree(later.page_files, page / "page", dirs_exist_ok=True)
    if later.media.is_dir():
        shutil.copytree(later.media, page / "media", dirs_exist_ok=True)
    (page / "index.html").write_text(authored_markup(after))
    result = activate_source(page)
    if result.error is not None:
        raise RuntimeError(result.error)


def unchecked(page: Path, before: Path, after: Path) -> None:
    """The new revision as Leaf writes it, and the old one's words under its files."""
    prepare_page(page, read_fixture(after), leaf_in_process, seed_log=False)
    last = max((page / "revisions").glob("*.html"), key=lambda path: path.stat().st_mtime)
    kept = [path for path in (page / "revisions").iterdir() if path.stem != last.stem]
    for path in kept:
        shutil.rmtree(path) if path.is_dir() else path.unlink()
    digest = last.stem.split("-", 1)[1]
    for path in (last, last.with_suffix("")):
        path.rename(path.with_name(f"r2-{digest}{path.suffix}"))
    first = page / "revisions" / f"r1-{digest}"
    shutil.copytree(page / "revisions" / f"r2-{digest}", first)
    first.with_suffix(".html").write_text(authored_markup(before))


def main() -> None:
    old, new, folder = sys.argv[1], sys.argv[2], Path(sys.argv[3])
    folder.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as made:
        scratch = Path(made)
        os.environ["XDG_STATE_HOME"] = str(scratch / "state")
        os.environ["XDG_CONFIG_HOME"] = str(scratch / "config")
        for name in [n for n in os.environ if re.match("CLAUDE|CODEX|LEAF|AI_AGENT", n)]:
            del os.environ[name]
        trees = tree(old, scratch / "old"), tree(new, scratch / "new")
        made_, unchecked_, refused = 0, 0, []
        for part in ("examples", "docs"):
            for after in sorted((trees[1] / part).rglob("*.html")):
                name = after.relative_to(trees[1])
                before = trees[0] / name
                if not before.exists() or before.read_bytes() == after.read_bytes():
                    continue
                page = folder / "-".join(name.with_suffix("").parts)
                try:
                    build(page, before, after)
                except Exception:  # noqa: BLE001 - today's Leaf refuses the old markup
                    shutil.rmtree(page, ignore_errors=True)
                    try:
                        unchecked(page, before, after)
                        unchecked_ += 1
                    except Exception as error:  # noqa: BLE001 - reported below
                        shutil.rmtree(page, ignore_errors=True)
                        refused.append(f"{name}: {str(error).splitlines()[0][:150]}")
                        continue
                made_ += 1
        print(f"{made_} pages, {unchecked_} with the old revision unchecked; {len(refused)} refused")
        print("\n".join(refused))


if __name__ == "__main__":
    main()
