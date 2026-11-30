"""Detecting when another copy of Leaf replaces or supersedes the running process's
install (`LoadedCopy`, `CopyReplaced`).

Long-running Leaf processes — page servers, Codex's delivery adapter, and between-turn
watches — outlive the hooks that start them and check here on each pass whether to
hand over to a newer installed copy."""

from __future__ import annotations

import contextlib
import os
from pathlib import Path

from leaf.base import state
from leaf.base.sessions import hooks_root
from leaf.base.state import still_named


class LoadedCopy:
    """The copy of Leaf this process loaded, held so that a process that outlives
    the hooks that start it can tell once another copy should run it: a page server
    and Codex's delivery adapter ask `successor`, and a watch between turns asks
    only `replaced`, since a newer watch from the session's copy takes over from it
    (`session.watch_between_turns`).

    A harness updates Leaf in one of two ways (`session-lifetime.md`, "Which Leaf
    runs a session"):

    - **New path without `.git`** (Claude Code): a process that loads the update
      runs hooks that record the new path (`hooks_root`). A non-git copy follows
      that path unless the caller opts out (`follow_hooks=False`, as a preview
      server does). A git checkout never follows `hooks_root`, so a server started
      from a checkout stays on that checkout.
    - **In place** (`replaced`): Codex and Antigravity replace the `PLUGIN_ROOT`
      directory itself, changing its inode; Pi resets its git clone and runs
      `git clean -fdx`, removing `.venv`. Holding an open descriptor on
      `PLUGIN_ROOT` detects directory replacement for every harness with no
      false trigger when Claude Code deletes an old versioned cache copy (whose
      `.venv` may disappear before its directory during `rm -rf`). Holding an
      open descriptor on `.venv` only in git clones detects Pi's clean in place.
      Asking Git which commit the copy holds would take a process each pass, would
      not work without `.git`, and would answer between Pi's reset and its clean,
      when a successor's environment would still be deleted."""

    def __init__(self, *, follow_hooks: bool = True) -> None:
        self._root = state.PLUGIN_ROOT
        is_git = (self._root / ".git").exists()
        self._follow_hooks = follow_hooks and not is_git
        self._dir: int | None = None
        self._venv: int | None = None
        with contextlib.suppress(FileNotFoundError):
            self._dir = os.open(self._root, os.O_RDONLY)
        if is_git:
            with contextlib.suppress(FileNotFoundError):
                self._venv = os.open(self._root / ".venv", os.O_RDONLY)

    def successor(self, session_id: str | None) -> Path | None:
        """The root of the copy that should now run this process for the session
        `session_id` names: another copy the session's hooks last ran (for a
        non-git copy that follows hooks), or else another copy standing at this
        one's path (`replaced`), or None while this copy stays."""
        if self._follow_hooks and session_id is not None:
            root = hooks_root(session_id)
            if (
                root is not None
                and root != self._root
                and os.access(root / "bin" / "leaf", os.X_OK)
            ):
                return root
        return self._root if self.replaced() else None

    def replaced(self) -> bool:
        """Whether another copy now stands at this copy's path: either `PLUGIN_ROOT`
        was replaced in place (Codex, Antigravity), or a git clone's `.venv` was
        removed in place (Pi). Between the two renames that replace a copy,
        `PLUGIN_ROOT` is absent and this returns False."""
        if not self._root.is_dir():
            return False
        if self._dir is not None and not still_named(self._dir, self._root):
            return True
        return self._venv is not None and not still_named(
            self._venv, self._root / ".venv"
        )

    def close(self) -> None:
        if self._dir is not None:
            os.close(self._dir)
            self._dir = None
        if self._venv is not None:
            os.close(self._venv)
            self._venv = None


class CopyReplaced(Exception):
    """A watch between turns has found another copy in place of the copy it loaded
    (`LoadedCopy.replaced`), as Pi puts one there when it updates its clone, and has
    stopped reading pages and let its lease go for that copy's watch to take
    (`hooks.main`). It is defined here rather than beside the watch so that
    `hooks.main` catches it without importing the watch, which a hook in a session
    holding no page never loads."""
