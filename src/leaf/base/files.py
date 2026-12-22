"""Saved source, immutable revisions, and stamped version addresses."""

import hashlib
import json
import os
import re
import sys
import time
from bisect import bisect_left
from collections.abc import Collection, Iterable
from itertools import accumulate
from pathlib import Path
from stat import S_ISDIR, S_ISREG

from leaf.base.locations import path_location
from leaf.base.page_memory import Slot, memo
from leaf.base.refusals import Refused
from leaf.base.schema import PAGE_WRITTEN, REVISION_NAME, VERSION_NAME
from leaf.base.state import record_name, replace_bytes

# The name an atomic write stages under, beside its target, for the moment before the
# rename (`replace_files` below). A reader of the directory looks past it: it is not yet
# any file the page has, and a look that counted it would see the page move twice for
# a write that moved it once.
STAGED = re.compile(r"\.leaf-[a-z0-9_]+\.tmp")


# The clock a filesystem stamps a write's modification time from. Linux reads the
# kernel's coarse clock, CLOCK_REALTIME_COARSE, which Python does not name: it moves
# once a jiffy (1–10ms by kernel build), so every write inside one tick carries the same
# time, nanosecond fields notwithstanding — measured on a 6.8 kernel, 94% of back-to-back
# rewrites of one file kept the time the write before set. APFS reads the fine clock,
# and no two of 20,000 back-to-back rewrites shared a time.
WRITE_CLOCK = 5 if sys.platform == "linux" else time.CLOCK_REALTIME

# The longest a stamp waits for that clock to move past a write: twice the slowest
# jiffy, so any tick ends inside it.
SETTLE_NS = 20_000_000


def write_clock() -> int:
    """The modification time a write made now would carry."""
    return time.clock_gettime_ns(WRITE_CLOCK)


def file_stamp(path: Path, *, changed: bool = False):
    """What the filesystem says a file or directory is: which one, when it was last
    written, and how big it is. A page directory holds files that are written once and
    read on every request, so what each one says is worked out once and kept under this
    stamp, and one rewritten since wears a different one. A path with nothing there
    stamps as None, which keeps nothing and reads every time.

    With `changed`, the stamp also carries the change time (`st_ctime_ns`), which moves
    with every write and with a change to anything else the filesystem says of the
    file, its permissions and its modification time among them. So it moves for a
    file that becomes unreadable, and for a same-size rewrite that puts the old
    modification time back, which leave the plain stamp as it was. A file someone
    else edits takes it (`file_bindings.observed`). Leaf's own files don't, since a
    hard link moves the change time too, and Leaf links a revision's files into the
    next revision.

    Every freshness key in leaf is built from these stamps — the page's reading that
    `leaf wait`, browser freshness reads and activation follow, neighbour discovery, and the
    caches of parsed files — so this is where a stamp is made exact. The time alone is
    not, while `write_clock` is still in the tick that stamped the last write: a second
    write inside it, to the same size, would leave the stamp unmoved — a data file
    rewritten in place, an entry added beside a removed one, an atomic replace whose
    staging file reused the inode the one before it freed. So a stamp is not taken
    until the clock has moved past the time it would carry, the later of the two
    times where it carries both. That is a wait of at most one tick for a reader right
    behind a writer, and none for anyone else. The stamp is then exact and stays the
    same while the path does, so a cache or a follower keyed on it neither misses a
    write nor wakes for one that did not happen.

    A time the clock does not pass within `SETTLE_NS` — a file dated ahead of the
    clock, or one rewritten on every tick — is not waited out. Its stamp carries what
    the path holds instead, the rule git applies to a racily clean index entry, until
    the clock passes that time and the stamp drops it. That is one move for an
    unchanged file, once per such time, and the price of exactness: a stamp without
    the contents would match one taken after a same-size rewrite in the tick the
    clock reaches the file's time."""
    settle_by = time.monotonic_ns() + SETTLE_NS
    while True:
        looked = write_clock()
        try:
            stat = path.stat()
            stamp = (stat.st_ino, stat.st_mtime_ns, stat.st_size)
            latest = stat.st_mtime_ns
            if changed:
                stamp = (*stamp, stat.st_ctime_ns)
                latest = max(latest, stat.st_ctime_ns)
            if latest < looked:
                return stamp
            if latest - looked >= SETTLE_NS or time.monotonic_ns() >= settle_by:
                return (*stamp, _contents(path, stat.st_mode))
        except OSError:
            return None
        time.sleep(0.001)


def _contents(path: Path, mode: int) -> bytes | None:
    """A digest of what a regular file holds, or of which entries a directory holds.
    Anything else — a FIFO, a socket — holds nothing a read could name without
    waiting on its writer."""
    if S_ISDIR(mode):
        with os.scandir(path) as entries:
            held = repr(
                sorted((entry.name, entry.inode()) for entry in entries)
            ).encode()
    elif S_ISREG(mode):
        held = path.read_bytes()
    else:
        return None
    return hashlib.blake2b(held, digest_size=16).digest()


def entry_stamps(directory: Path, ignored: Collection[str]) -> list[tuple[str, object]]:
    """Each direct child of a directory by name and stamp, in name order.

    Leaves out the names in `ignored`, which each caller chooses by what its reading
    depends on, and every file an atomic write is still staging (`STAGED`), which no
    reader depends on."""
    return sorted(
        (entry.name, file_stamp(entry))
        for entry in directory.iterdir()
        if entry.name not in ignored and not STAGED.fullmatch(entry.name)
    )


VERSION_FILE = re.compile(rf"{VERSION_NAME}\.html")
REVISION_FILE = re.compile(rf"{REVISION_NAME}\.html")


def version_num(name: str) -> int:
    """A version's number is its identity; its file name only renders it. So
    everything that orders or addresses versions parses the number out rather
    than working on the name, and the names carry no zero padding — padding is
    what you add to make a string comparison come out right, and nothing here
    compares names. `v10.html` precedes `v9.html` in every ordering a string
    has, and follows it in the only one that means anything."""
    match = VERSION_FILE.fullmatch(name)
    assert match is not None
    return int(match.group("version"))


def version_name(version: int) -> str:
    return f"v{version}.html"


def revision_num(name: str) -> int:
    """The ordered identity carried by an immutable revision file."""
    match = REVISION_FILE.fullmatch(name)
    assert match is not None
    return int(match.group("revision"))


class _RevisionFiles(Slot):
    """The revision markers a page's `revisions/` holds, by order, kept under that
    directory's stamp. A marker appears by a rename into the directory
    (`revision_artifact.activate_artifact`), and every entry added, removed or renamed
    there moves the stamp, so a held listing is the directory's current one. A server
    answers each of a document's few hundred module requests from this listing,
    which would otherwise be a directory scan apiece."""


def _revision_files(page_dir: Path) -> dict[int, tuple[str, ...]]:
    """Each revision's marker file names, in revision order."""
    directory = page_dir / "revisions"
    stamp = file_stamp(directory)
    if stamp is None:
        return {}
    return memo(page_dir, _RevisionFiles).get(stamp, lambda: _scan_revisions(directory))


def _scan_revisions(directory: Path) -> dict[int, tuple[str, ...]]:
    found: dict[int, list[str]] = {}
    with os.scandir(directory) as entries:
        for entry in entries:
            if REVISION_FILE.fullmatch(entry.name) and entry.is_file():
                found.setdefault(revision_num(entry.name), []).append(entry.name)
    return {revision: tuple(sorted(found[revision])) for revision in sorted(found)}


def revision_names(page_dir: Path) -> dict[int, str]:
    """Each revision's immutable marker file name, in revision order."""
    markers = _revision_files(page_dir)
    if any(len(names) > 1 for names in markers.values()):
        raise Refused("more than one immutable revision has the same order")
    return {revision: names[0] for revision, names in markers.items()}


def list_revisions(page_dir: Path) -> list[int]:
    return list(revision_names(page_dir))


def revision_path(page_dir: Path, revision: int) -> Path:
    """Resolve one ordered revision to its content-addressed immutable file."""
    revisions = page_dir / "revisions"
    names = _revision_files(page_dir).get(revision, ())
    if len(names) != 1:
        if not names:
            raise Refused(f"no revision r{revision} in {revisions}")
        raise Refused(f"more than one immutable file records revision r{revision}")
    return revisions / names[0]


def latest_revision(page_dir: Path) -> int | None:
    """The newest valid revision, or None on a page with none yet."""
    revisions = list_revisions(page_dir)
    return revisions[-1] if revisions else None


def missing_revision(page_dir: Path) -> str:
    return f"no active revision; write {page_dir / 'index.html'} first"


def require_revision(page_dir: Path) -> int:
    """The newest valid revision; a command that needs one stops without it."""
    revision = latest_revision(page_dir)
    if revision is None:
        raise Refused(missing_revision(page_dir))
    return revision


def stray_link(page_dir: Path) -> Path | None:
    """A symbolic link in a page's directory under a name Leaf alone writes
    (`schema.PAGE_WRITTEN`), or None. Leaf makes none, and what it wrote through one
    would go wherever the link leads, so a command naming the page refuses it, as does
    whatever writes the page's layer record (`refuse_stray_link`)."""
    try:
        with os.scandir(page_dir) as entries:
            return next(
                (
                    page_dir / entry.name
                    for entry in entries
                    if entry.is_symlink() and record_name(entry.name) in PAGE_WRITTEN
                ),
                None,
            )
    except (FileNotFoundError, NotADirectoryError):
        return None


def refuse_stray_link(page_dir: Path) -> None:
    if link := stray_link(page_dir):
        raise Refused(
            f"{link} is a symbolic link, and Leaf keeps the page's own files there;"
            " put what it leads to in its place, or remove it"
        )


def unfinished_activations(page_dir: Path, events: list) -> list[dict]:
    """The first admitted event naming each activation whose revision marker is
    not yet written: an activation interrupted between its prerequisite and its
    marker (`revision_artifact`), in log order. Only a revision's own name counts,
    since finishing one writes the file it names."""
    written = set(list_revisions(page_dir))
    unfinished: dict[int, dict] = {}
    for event in events:
        name = event.get("activation")
        if (
            name
            and re.fullmatch(REVISION_NAME, name)
            and event["revision"] not in written
        ):
            unfinished.setdefault(event["revision"], event)
    return list(unfinished.values())


def version_revisions(events: list) -> dict[int, int]:
    """Stamped version number to the exact revision each `version` event stamped."""
    return {
        event["version"]: event["revision"]
        for event in events
        if event["kind"] == "version"
    }


def stamped_version(events: list, revision: int) -> int | None:
    """The stamp on a revision, if it has one."""
    return next(
        (
            event["version"]
            for event in events
            if event["kind"] == "version" and event["revision"] == revision
        ),
        None,
    )


def version_descriptors(events: list, revisions: Collection[int]) -> list[dict]:
    """The stamps whose `version` event names an available immutable revision."""
    mappings = version_revisions(events)
    return [
        {
            "version": version,
            "revision": mappings[version],
            "url": f"/versions/{version_name(version)}",
        }
        for version in sorted(mappings)
        if mappings[version] in revisions
    ]


def document_descriptor(
    revision: int,
    events: list,
    *,
    url: str,
    executable: str,
    activated_at: str,
) -> dict:
    """One revision's live address, stamp or draft label, and captured identity.

    Filesystem readers supply the immutable marker and capture metadata; the log
    alone determines whether this document is a stamped version or a draft.
    A client compares the executable identity with its delivered document to
    decide whether it needs a fresh document; a new stamp alone does not.
    """
    return {
        "revision": revision,
        "version": stamped_version(events, revision),
        "url": url,
        "label": revision_labels(events, [revision])[revision],
        # The capture decides executable identity, independently of stamps.
        "executable": executable,
        "activated_at": activated_at,
    }


def revision_labels(events: list, revisions: Iterable[int]) -> dict[int, str]:
    """Each revision named by the stamps available at that point:
    its own stamp, else the newest stamp on an earlier revision.

    One pass over the log labels every revision, so a reading that labels them all
    grows with the page, not with revisions times events."""
    stamps = sorted(
        (event["revision"], event["version"])
        for event in events
        if event["kind"] == "version"
    )
    stamped = dict(stamps)
    # The newest version stamped on any revision up to each stamped revision.
    newest = list(accumulate((version for _, version in stamps), max))
    stamped_revisions = [revision for revision, _ in stamps]
    labels = {}
    for revision in revisions:
        if version := stamped.get(revision):
            labels[revision] = f"v{version}"
        elif earlier := bisect_left(stamped_revisions, revision):
            labels[revision] = f"Draft after v{newest[earlier - 1]}"
        else:
            labels[revision] = "Draft"
    return labels


def stamped_versions(page_dir: Path, events: list) -> list:
    """Stamped versions whose stamp and mapped immutable revision both exist."""
    return [
        item["version"]
        for item in version_descriptors(events, list_revisions(page_dir))
    ]


def read_json(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None


def replace_files(files: list) -> None:
    """Durably stage every write before replacing its target."""
    targets = [
        path.resolve() if follow_symlink and path.is_symlink() else path
        for path, _, follow_symlink in files
    ]
    located_targets = [path_location(target) for target in targets]
    if any(
        left == right
        for index, left in enumerate(located_targets)
        for right in located_targets[index + 1 :]
    ):
        raise Refused("two staged files resolve to the same target")
    replace_bytes(
        [
            (target, data, follow_symlink or not path.is_symlink())
            for (path, data, follow_symlink), target in zip(files, targets, strict=True)
        ]
    )
