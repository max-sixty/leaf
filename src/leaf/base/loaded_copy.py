"""Loading the whole of this copy of Leaf into a process that can outlive it.

Codex, Pi and Antigravity update Leaf by replacing its directory in place, so a module
imported afterwards would come from the new copy. A page server, Codex's delivery
adapter, and Pi's watch and pages follower outlive the hooks that start them, so each
calls `load_copy` as it starts. From then on it runs the copy it loaded, whatever stands
at its path, until the session's next prompt moves the session to the new copy
(`reconnect`)."""

import os
from pathlib import Path

import leaf
from leaf.base.refusals import Refused

# What `leaf`'s functions import as they run, beyond the standard library, which stands
# outside the copy. Playwright is left out: only a command drives a browser.
_IMPORTED_IN_FUNCTIONS = (
    "jmespath",
    "jsonschema",
    "markdown_it",
    "mdit_py_plugins.tasklists",
    "psutil",
    "pywhatwgurl",
    "referencing.jsonschema",
    "regress",
    "tinycss2",
    "tree_sitter",
    "tree_sitter_javascript",
    "uvicorn",
    "watchdog.observers",
    "websockets.sync.client",
)


def _standing() -> list[tuple[int, int] | None]:
    """What moves as another copy takes this one's path: the directory itself, or, in a
    git clone an update resets, the log of its commits."""
    root = Path(__file__).resolve().parents[3]
    reading = []
    for path, field in ((root, "st_ino"), (root / ".git/logs/HEAD", "st_mtime_ns")):
        try:
            stat = os.stat(path)
        except (FileNotFoundError, NotADirectoryError):
            reading.append(None)
        else:
            reading.append((stat.st_dev, getattr(stat, field)))
    return reading


# `__main__` imports this module first, so this reading precedes every other import.
_AT_START = _standing()


def load_copy() -> None:
    """Import every module of `leaf` and of its environment that this process may use,
    and refuse to go on where another copy took this one's place meanwhile. What the
    process read of its copy before this call, such as which Leaf it is
    (`layer.payload_provenance`), is then all of one copy."""
    import importlib
    import pkgutil

    for module in pkgutil.walk_packages(leaf.__path__, "leaf."):
        if module.name != "leaf.__main__":
            importlib.import_module(module.name)
    for name in _IMPORTED_IN_FUNCTIONS:
        importlib.import_module(name)
    if _standing() != _AT_START:
        raise Refused("Leaf was updated as this process started")
