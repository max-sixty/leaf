# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""What Git says each of the sessions' worktrees and branches has changed, for
`sessions.py watch`.

A place is `(directory, branch)`: a worktree's root with None, or a repository's
Git directory with the name of a branch on `origin`. Its reading is an entry of a
session's `changes` in the `fleet-sessions` contract. A place that Git can't read, such
as a deleted worktree, a branch not fetched or a repository with no `origin/HEAD`, has
none.

It never fetches. Each pass reads the `origin` refs of each repository once, and a place
again only where its session has acted or the refs it is read against have moved.
"""

from __future__ import annotations

import os
import subprocess
from collections.abc import Iterable
from pathlib import Path
from typing import NamedTuple

Place = tuple[str, str | None]
# Reading a worktree writes nothing there and starts no daemon.
GIT = ("git", "--no-optional-locks", "-c", "core.fsmonitor=false")


def git(directory: str, *args: str) -> str:
    return subprocess.run(
        [*GIT, "-C", directory, *args],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        encoding="utf-8",
        errors="surrogateescape",
        check=True,
    ).stdout


def lines_in(path: Path) -> int:
    """The lines Git would count as added were the untracked file at `path` committed."""
    if path.is_symlink():
        return 1
    try:
        with path.open("rb") as file:
            if b"\0" in file.read(8000):
                return 0
            file.seek(0)
            return sum(1 for _ in file)
    except OSError:
        return 0


def lands_nothing(directory: str, default: str, head: str) -> bool:
    """Whether merging `head` into `default` would change nothing."""
    try:
        merged = git(directory, "merge-tree", "--write-tree", default, head)
    except subprocess.CalledProcessError as error:
        if error.returncode == 1:  # A conflict.
            return False
        raise
    return merged == git(directory, "rev-parse", f"{default}^{{tree}}")


def measured(
    path: str | None, directory: str, default: str, head: str, landed: bool
) -> dict:
    """The lines `head`, and the files of the worktree at `path` where there is one, add
    and remove since `head` left `default`, and whether they have landed there, where
    `landed` says that `head` had by an earlier reading."""
    base = git(directory, "merge-base", default, head).strip()
    plain = ["--no-ext-diff", "--no-textconv", "--numstat"]
    # Without a second commit, Git compares the worktree's files.
    listed = git(path or directory, "diff", *plain, base, *([] if path else [head]))
    counts = [line.split("\t", 2)[:2] for line in listed.splitlines()]
    # Git gives a binary file no counts.
    counts = [(int(plus), int(minus)) for plus, minus in counts if plus != "-"]
    added, removed = sum(plus for plus, _ in counts), sum(minus for _, minus in counts)
    uncommitted = False
    if path:
        shown = ["--porcelain", "-z", "--no-renames", "--untracked-files=all"]
        for entry in git(path, "status", *shown).split("\0"):
            # An entry ending in a slash is another repository inside this one, such as
            # a worktree.
            if entry and not entry.endswith("/"):
                uncommitted = True
                if entry.startswith("?? "):
                    added += lines_in(Path(path, entry[3:]))
    return {
        "added": added,
        "removed": removed,
        "landed": not uncommitted
        and head != base
        # Once later work on the default branch changes the same lines, merging `head`
        # again would conflict.
        and (landed or lands_nothing(directory, default, head)),
    }


class Reading(NamedTuple):
    repository: str | None
    # The commits of the default branch and of the place's own branch on `origin`.
    refs: tuple[str | None, str | None]
    head: str | None
    change: dict | None


class Changes:
    def __init__(self) -> None:
        self.readings: dict[Place, Reading] = {}
        self.origins: dict[str, dict[str, str]] = {}

    def read(self, places: Iterable[Place], acted: set[Place]) -> dict[Place, dict]:
        """The change at each of `places` that has one, where `acted` are the places of
        the sessions that have acted since the last call."""
        self.origins = {}
        kept: dict[Place, Reading] = {}
        for place in places:
            directory, branch = place
            if place in kept or not os.path.isdir(directory):
                continue
            last = self.readings.get(place)
            # A branch's reading rests on its refs alone.
            if (
                last
                and (branch or place not in acted)
                and last.refs == self.refs(last.repository, branch)
            ):
                kept[place] = last
            else:
                kept[place] = self.reading(directory, branch, last)
        self.readings = kept
        return {place: found.change for place, found in kept.items() if found.change}

    def refs(
        self, repository: str | None, branch: str | None
    ) -> tuple[str | None, str | None]:
        if repository is None:
            return None, None
        if repository not in self.origins:
            try:
                form = "--format=%(refname) %(objectname)"
                listed = git(repository, "for-each-ref", form, "refs/remotes/origin")
            except (OSError, subprocess.CalledProcessError):
                listed = ""
            self.origins[repository] = dict(
                line.split(" ") for line in listed.splitlines()
            )
        origin = self.origins[repository]
        return (
            origin.get("refs/remotes/origin/HEAD"),
            origin.get(f"refs/remotes/origin/{branch}") if branch else None,
        )

    def reading(
        self, directory: str, branch: str | None, last: Reading | None
    ) -> Reading:
        repository = path = head = None
        refs = self.refs(None, branch)
        try:
            if branch:
                repository, name = directory, branch
                refs = self.refs(repository, branch)
                default, head = refs
            else:
                show = ["--path-format=absolute", "--show-toplevel", "--git-common-dir"]
                path, repository, head, ref = git(
                    directory,
                    "rev-parse",
                    *show,
                    "HEAD",
                    "--symbolic-full-name",
                    "HEAD",
                ).splitlines()
                refs = self.refs(repository, branch)
                default = refs[0]
                name = None if ref == "HEAD" else ref.removeprefix("refs/heads/")
            if default is None or head is None:
                return Reading(repository, refs, head, None)
            shared = Path(repository)
            before = last.change if last and last.head == head else None
            change = {
                "path": path,
                "repository": shared.parent.name
                if shared.name.startswith(".")
                else shared.name.removesuffix(".git"),
                "branch": name,
                **measured(
                    path, directory, default, head, bool(before and before["landed"])
                ),
            }
        except (OSError, ValueError, subprocess.CalledProcessError):
            return Reading(repository, refs, head, None)
        return Reading(repository, refs, head, change)
