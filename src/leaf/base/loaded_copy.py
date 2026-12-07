"""Detecting when another copy of Leaf replaces the running process's install in
place (`LoadedCopy`, `CopyReplaced`).

Long-running Leaf processes — page servers, Codex's delivery adapter, and between-turn
watches — outlive the hooks that start them and check here on each pass whether to
hand over to the copy now at their path."""

from __future__ import annotations

from leaf.base import state
from leaf.base.state import still_named


class LoadedCopy:
    """The copy of Leaf this process loaded, held so that a process that outlives
    the hooks that start it can tell once another copy stands at its path
    (`replaced`): a page server and Codex's delivery adapter then hand over to it,
    and a watch between turns lets a newer watch from that copy take over
    (`session.watch_between_turns`).

    Codex and Antigravity update a copy by replacing the `PLUGIN_ROOT` directory
    itself, changing its inode; Pi resets its git clone and runs `git clean -fdx`,
    removing `.venv` (`session-lifetime.md`, "Which Leaf runs a session"). Holding
    an open descriptor on `PLUGIN_ROOT` detects directory replacement for every
    harness with no false trigger when Claude Code deletes an old versioned cache
    copy (whose `.venv` may disappear before its directory during `rm -rf`).
    Holding an open descriptor on `.venv` only in git clones detects Pi's clean in
    place. Asking Git which commit the copy holds would take a process each pass,
    would not work without `.git`, and would answer between Pi's reset and its
    clean, when a successor's environment would still be deleted. Claude Code
    installs an update at a new path instead, and the hooks of a session that runs
    it move the session's servers there (`reconnect`)."""

    def __init__(self) -> None:
        self._root = state.PLUGIN_ROOT
        self._dir, self._venv = state.LOADED_COPY_FDS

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


class CopyReplaced(Exception):
    """A watch between turns has found another copy in place of the copy it loaded
    (`LoadedCopy.replaced`), as Pi puts one there when it updates its clone, and has
    stopped reading pages and let its lease go for that copy's watch to take
    (`hooks.main`). It is defined here rather than beside the watch so that
    `hooks.main` catches it without importing the watch, which a hook in a session
    holding no page never loads."""
