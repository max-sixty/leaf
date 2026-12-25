"""Filesystem path identity, containment, and the locks named by a path."""

import contextlib
import fcntl
import hashlib
import os
from pathlib import Path
from typing import NamedTuple

from leaf.base.state import flocked


class PathLocation(NamedTuple):
    """A path in the one form containment can be read off without touching disk.

    `lineage` is the filesystem identity — `samefile`'s own pair — of the deepest
    existing ancestor and of every ancestor above it, deepest first; `tail` is
    the components below that ancestor which don't exist yet, as they were spelled.
    Two of these answer every question below by comparison alone, so a caller
    comparing many paths reads each from disk once."""

    lineage: tuple
    tail: tuple


def path_location(path: Path) -> PathLocation:
    """Read a path into the form above."""
    ancestor = path.resolve()
    tail = []
    while True:
        try:
            identity = ancestor.stat()
        except (FileNotFoundError, NotADirectoryError):
            tail.append(ancestor.name)
            ancestor = ancestor.parent
            continue
        break
    lineage = [(identity.st_dev, identity.st_ino)]
    # The ancestors of a path that resolved all exist, so a failure here is the
    # filesystem moving under the command and belongs to whoever called it.
    for parent in ancestor.parents:
        above = parent.stat()
        lineage.append((above.st_dev, above.st_ino))
    return PathLocation(tuple(lineage), tuple(reversed(tail)))


def location_is_within(here: PathLocation, there: PathLocation) -> bool:
    """The one implementation of containment; everything below reads it.

    An existing `there` is reached by finding its identity among `here`'s
    ancestors. One that doesn't exist yet is reached only from the same deepest
    existing ancestor, with its tail as a prefix."""
    if not there.tail:
        return there.lineage[0] in here.lineage
    return (
        here.lineage[0] == there.lineage[0]
        and here.tail[: len(there.tail)] == there.tail
    )


def path_is_within(path: Path, root: Path) -> bool:
    """Filesystem-aware containment, including not-yet-created descendants."""
    return location_is_within(path_location(path), path_location(root))


def paths_same(left: Path, right: Path) -> bool:
    # Containment both ways is equality of the canonical form: neither path can
    # be a strict ancestor of the other and still contain it.
    return path_location(left) == path_location(right)


def canonical_path(path: Path, *, strict: bool = False) -> Path:
    """`path` resolved and spelled as the filesystem stores it.

    A case-insensitive volume opens `Notes.txt` when asked for `NOTES.TXT`, and
    `resolve` keeps the spelling it was asked for, while native notifications and
    directory listings report the stored one. A path Leaf keeps, keys state on, or
    compares with notifications therefore enters in this form, so each file has one
    spelling. Darwin names an open descriptor's stored path (`F_GETPATH`); on another
    platform the resolved path stands. Components below the deepest existing
    ancestor keep the spelling asked for, since nothing stores them yet."""
    resolved = path.resolve(strict=strict)
    if not hasattr(fcntl, "F_GETPATH"):
        return resolved
    ancestor, tail = resolved, []
    while True:
        try:
            # O_NONBLOCK keeps a FIFO from waiting for a writer.
            descriptor = os.open(ancestor, os.O_RDONLY | os.O_NONBLOCK)
        except (FileNotFoundError, NotADirectoryError):
            tail.append(ancestor.name)
            ancestor = ancestor.parent
            continue
        break
    try:
        # 1024 is Darwin's MAXPATHLEN, the longest path F_GETPATH answers.
        stored = fcntl.fcntl(descriptor, fcntl.F_GETPATH, bytes(1024))
    finally:
        os.close(descriptor)
    return Path(os.fsdecode(stored.rstrip(b"\0"))).joinpath(*reversed(tail))


def path_lock_key(path: Path) -> str:
    """A destination's lock name, stable across creation and atomic replacement.

    Inode identities used for containment change when a writer creates or replaces
    the destination, so a lock must instead name its `canonical_path`.
    """
    return hashlib.sha256(str(canonical_path(path.expanduser())).encode()).hexdigest()


# Where `path_lock` keeps its lock files, one per key.
PATH_LOCKS = Path("/tmp") / f"leaf-path-locks-{os.getuid()}"


@contextlib.contextmanager
def path_lock(*paths: Path):
    """Hold an exclusive lock named by each of `paths` (`path_lock_key`) while the
    block runs, taken in one order, so holders of overlapping sets never deadlock.

    The lock home is machine-local, independent of XDG_STATE_HOME and TMPDIR: two
    Leaves with different state homes writing one path still serialize, and nothing
    is written beside the path, which may be authored code or not yet validated."""
    PATH_LOCKS.mkdir(mode=0o700, exist_ok=True)
    with contextlib.ExitStack() as held:
        for key in sorted({path_lock_key(path) for path in paths}):
            held.enter_context(flocked(PATH_LOCKS / f"{key}.lock"))
        yield
