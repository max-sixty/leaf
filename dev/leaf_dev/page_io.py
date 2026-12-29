"""Leaf's launcher and state home, and a lock on a file, for `leaf-dev setup`."""

import contextlib
import fcntl
import os
import stat
from pathlib import Path

# Resolved from this module so `launcher()` still reaches this checkout's `bin/leaf`
# when a test overrides `leaf_dev.ROOT` to a scratch checkout.
PLUGIN_ROOT = Path(__file__).resolve().parents[2]


def launcher() -> Path:
    """Path to this checkout's `bin/leaf` launcher."""
    return PLUGIN_ROOT / "bin" / "leaf"


def leaf_state_home() -> Path:
    """`$XDG_STATE_HOME/leaf` (`~/.local/state/leaf`), created owner-only (`0700`)."""
    root = os.environ.get("XDG_STATE_HOME") or Path.home() / ".local" / "state"
    home = Path(root) / "leaf"
    try:
        if stat.S_IMODE(home.stat().st_mode) != 0o700:
            home.chmod(0o700)
    except FileNotFoundError:
        home.mkdir(mode=0o700, parents=True, exist_ok=True)
    return home


@contextlib.contextmanager
def flocked(path: Path):
    """Hold an exclusive POSIX `flock(2)` lock on `path` while the block runs."""
    with open(path, "a+b") as lock:
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(lock.fileno(), fcntl.LOCK_UN)
