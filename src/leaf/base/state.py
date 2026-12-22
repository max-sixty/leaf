"""Machine storage, cross-process locking, timestamps, the page protocol
(`kernel_protocol`), and the persisted record (`Record`).

Storage paths, atomic file replacement, cross-process `flock` serialization,
RFC 3339 timestamps, and schema-declared JSON records are shared below the page
model.
"""

from __future__ import annotations

import contextlib
import fcntl
import functools
import hashlib
import json
import os
import re
import stat
import tempfile
import time
from collections.abc import Mapping
from datetime import datetime
from pathlib import Path
from typing import cast

# Installation paths start at the plugin, independent of its instruction skills.
PLUGIN_ROOT = Path(__file__).resolve().parents[3]


def _open_dir(path: Path) -> int | None:
    with contextlib.suppress(FileNotFoundError):
        return os.open(path, os.O_RDONLY)
    return None


def copy_descriptors(root: Path) -> tuple[int | None, int | None]:
    """Open directory descriptors for `root` and (in a git clone) its `.venv`."""
    return (
        _open_dir(root),
        _open_dir(root / ".venv") if (root / ".git").exists() else None,
    )


# Capture this copy's directory identity on first import, before later modules
# load, so an in-place update landing during process startup is still detected.
LOADED_COPY_FDS = copy_descriptors(PLUGIN_ROOT)


def launcher() -> Path:
    """Path to this Leaf install's `bin/leaf` launcher, read from `PLUGIN_ROOT`."""
    return PLUGIN_ROOT / "bin" / "leaf"


EVENTS_FILE = "events.jsonl"


def state_home() -> Path:
    """$XDG_STATE_HOME/leaf (~/.local/state/leaf/) — pages/ holds page
    directories by convention, claims/ the last claimant of every known page,
    sessions/ the live watcher leases, packages/ the packages `package install` copied here,
    screens/ the last render check's screens of each page, pictures/ the
    pictures `page picture` drew of its drawing comments, and access.json
    the one key every page here is served with (`server.host_key`), beside the
    access.lock its first mint takes. State, not config: claim records carry pids
    and absolute paths, while page service records carry ports, so this state is
    bound to this machine, as is the key that reaches it.

    Owner-only: the key is what stands between another local user and a log that
    outranks the document, and a 0644 file under a traversable path hands it to
    anyone on a shared machine. Every path into the state home resolves through
    this call, which creates the home 0700 and returns an existing one to 0700, so
    the mode holds whichever Leaf or tool made the directory."""
    root = os.environ.get("XDG_STATE_HOME") or Path.home() / ".local" / "state"
    home = Path(root) / "leaf"
    # Reading the mode, not `is_dir`, tells a missing home from one a sandbox hides,
    # whose refusal the command words with the way out (`machine.sandbox_refusal`).
    try:
        hold_mode(home, 0o700)
    except FileNotFoundError:
        home.mkdir(mode=0o700, parents=True, exist_ok=True)
    return home


def hold_mode(path: Path, mode: int) -> None:
    """Give `path` exactly the permission bits `mode`, writing only when they
    differ, so a reader confined to reads, such as a sandboxed command, can still
    resolve a path whose mode already holds."""
    if stat.S_IMODE(path.stat().st_mode) != mode:
        path.chmod(mode)


def sessions_home() -> Path:
    """The state home's session directory, created on first use."""
    sessions = state_home() / "sessions"
    sessions.mkdir(exist_ok=True)
    return sessions


def session_file(session_id: str, suffix: str) -> Path:
    """One state-home file belonging to a single harness session.

    A harness's session id is not a filename, so the session is named by a digest of
    it. Every file one session owns — its leases and their locks, and a
    Codex task's deliveries and adapter log — is that one name with a different
    suffix, in the state home's `sessions/`.
    """
    return sessions_home() / f"{session_key(session_id)}.{suffix}"


def session_key(session_id: str) -> str:
    """The name every file of the session starts with (`session_file`)."""
    return hashlib.sha256(session_id.encode()).hexdigest()[:32]


def page_key(page_dir: Path) -> str:
    """A filesystem-safe identity for state held outside one page directory."""
    return hashlib.sha256(str(page_dir.resolve()).encode()).hexdigest()


@contextlib.contextmanager
def flocked(path: Path, *, deadline: float | None = None):
    """An exclusive lock held while the block runs — the one serialization
    primitive here. The log serializes appends, cursor and status updates, and
    claim and delivery transitions. Stable purpose locks serialize contract or service
    transitions; a `.lock` beside a registry of JSON files serializes updates
    to them, since the files themselves are replaced by rename and a lock on a
    replaced inode holds nothing.

    The event log is a lease as well as the page's init marker
    (`event_log.initialized`). A transaction racing page deletion must not recreate
    it and turn a deleted directory back into a page, so it is opened, never
    created, and it outlives the lock.

    A purpose lock's file is created on first use and remains after release.
    What the block wrote through the file is flushed before the lock is let go
    (`flocked_descriptor`).

    A `deadline`, a `time.monotonic()` reading, bounds the wait: a lock still held
    by then raises TimeoutError, for a taker that must finish by a harness's
    deadline more than it must take the lock."""
    events = path.name == EVENTS_FILE
    flags = os.O_RDWR if events else os.O_RDWR | os.O_CREAT | os.O_APPEND
    with (
        flocked_descriptor(path, flags, deadline=deadline) as held,
        open(held, "r+b" if events else "a+b", closefd=False) as f,
    ):
        yield f


@contextlib.contextmanager
def flocked_descriptor(path: Path, flags: int, *, deadline: float | None = None):
    """The descriptor `os.open` gives `path` under `flags`, exclusively locked while
    the block runs (`flocked`, `leases.page_locked`).

    Every acquired descriptor is checked against its path, since a shared-path
    replacement while a taker waits must never let it enter a transaction on an
    inode other takers can no longer find; one that lost its path is let go and
    the path opened again. This also covers a page replaced with a new event log.
    Each descriptor is unlocked before it is closed, since a subprocess another
    thread starts meanwhile holds a copy of the descriptor until its exec, and
    closing alone would keep the next taker waiting on that child
    (`release_lease`)."""
    held = _locked(path, flags, deadline)
    try:
        yield held
    finally:
        fcntl.flock(held, fcntl.LOCK_UN)
        os.close(held)


@contextlib.contextmanager
def flocked_for_start(path: Path, *, deadline: float | None = None):
    """`flocked`, yielding a descriptor the block may hand to a process it starts
    (`detached.starting_detached`). The lock then stands until both this block and
    that process have closed it, so it is closed here without unlocking, which would
    end that process's hold too."""
    held = _locked(path, os.O_RDWR | os.O_CREAT, deadline)
    try:
        yield held
    finally:
        os.close(held)


def _locked(path: Path, flags: int, deadline: float | None) -> int:
    """`path` opened under `flags` and exclusively locked (`flocked_descriptor`)."""
    while True:
        held = os.open(path, flags, 0o666)
        try:
            acquire(held, path, deadline)
            if still_named(held, path):
                return held
            fcntl.flock(held, fcntl.LOCK_UN)
        except BaseException:
            os.close(held)
            raise
        os.close(held)


def acquire(f, path: Path, deadline: float | None) -> None:
    """Take `f`'s exclusive lock, `f` a file or a descriptor, before `deadline`
    where one is given (`flocked`); a deadline already past still takes a free lock."""
    if deadline is None:
        fcntl.flock(f, fcntl.LOCK_EX)
        return
    while True:
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return
        except BlockingIOError:
            if time.monotonic() >= deadline:
                raise TimeoutError(
                    f"{path} could not be acquired before the deadline"
                ) from None
            time.sleep(0.01)


def still_named(held: int, path: Path) -> bool:
    """Whether PATH still names the file the descriptor HELD was opened on.

    A shared path can change while a taker waits. Checking after acquisition lets
    it retry on the currently named inode before entering its transaction."""
    try:
        return os.path.samestat(os.fstat(held), os.stat(path))
    except FileNotFoundError:
        return False


RFC3339_DATE_TIME = re.compile(
    r"^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})$"
)


def aware_instant(value: str):
    """The one parse of Leaf's date-time format, or None where the spelling fails."""
    if not RFC3339_DATE_TIME.fullmatch(value):
        return None
    normalized = value[:-1] + "+00:00" if value[-1] in "Zz" else value
    try:
        parsed = datetime.fromisoformat(normalized)
    except ValueError:
        return None
    return parsed if parsed.utcoffset() is not None else None


def now_iso() -> str:
    """Now in Leaf's date-time format, which `aware_instant` reads."""
    return datetime.now().astimezone().isoformat(timespec="milliseconds")


def fsync_parents(paths) -> None:
    """Make these files' directory entries durable, not just their contents.

    A create or a rename is a directory write, and it survives a crash only once
    the directory itself is synced, so every writer that adds or replaces a page
    or package member ends with this.
    """
    for parent in {path.parent for path in paths}:
        fd = os.open(parent, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def replace_bytes(writes: list) -> None:
    """Durably stage bytes before replacing their targets.

    Each write is (target, bytes, preserve_mode). The higher file boundary validates
    target identity before a multi-file replacement; a single JSON write needs no
    comparison. A caller resolving a symlink decides its target before entering.
    New files are owner-readable and owner-writable (0600).
    Preserved modes include special permission bits. Apply them after flushing all
    data, since writing can clear set-user-ID and set-group-ID bits on POSIX files.
    """
    staged = []
    try:
        for target, data, preserve_mode in writes:
            fd, name = tempfile.mkstemp(
                prefix=".leaf-", suffix=".tmp", dir=target.parent
            )
            tmp = Path(name)
            staged.append((tmp, target))
            with os.fdopen(fd, "wb") as stream:
                stream.write(data)
                stream.flush()
                if preserve_mode:
                    try:
                        os.fchmod(stream.fileno(), stat.S_IMODE(target.stat().st_mode))
                    except FileNotFoundError:
                        pass  # no target to preserve a mode from
                os.fsync(stream.fileno())
        for tmp, target in staged:
            os.replace(tmp, target)
        fsync_parents(target for target, _data, _mode in writes)
    finally:
        for tmp, _ in staged:
            tmp.unlink(missing_ok=True)


def json_bytes(obj, *, indent=None) -> bytes:
    return (json.dumps(obj, ensure_ascii=False, indent=indent) + "\n").encode()


def write_json(path: Path, obj) -> None:
    """Atomically replace a JSON file, preserving a regular target's mode."""
    replace_bytes([(path, json_bytes(obj), not path.is_symlink())])


# The running Leaf's kernel registry, the facts no layer changes. Its `$events` state
# the page protocol (`kernel_protocol`), and `registry.kernel` reads the rest. It sits
# in the runtime, which the browser reads it from too (`runtime/state/kernel-facts.js`),
# and composition lays each layer over it (`registry.layer.merged_registry`).
KERNEL_REGISTRY = PLUGIN_ROOT / "browser" / "runtime" / "kernel-registry.json"


@functools.cache
def kernel_registry() -> dict:
    """The kernel registry (`KERNEL_REGISTRY`), read once."""
    return json.loads(KERNEL_REGISTRY.read_text(encoding="utf-8"))


def kernel_protocol() -> int:
    """The page protocol: the number of the contract between a page and the Leaf
    serving it, which a page's layer record names in its `format`
    (`registry.storage.LAYER`). It versions the other records Leaf keeps outside a
    page too (`Record`)."""
    return kernel_registry()["$events"]["protocol"]


def installed_protocol(root: Path = PLUGIN_ROOT) -> int:
    """The protocol of the kernel registry on disk now in the copy of Leaf at `root`,
    this one or another (`sessions.hooks_behind`). This copy's moves past
    `kernel_protocol` when the checkout a long-running process loaded moves on under
    it, as a worktree's does when its branch is updated: the process still speaks the
    protocol it loaded, and the newer Leaf the session's hooks now run reads that
    process's leases as no one's (`leases.lease_speaks_here`)."""
    registry = root / KERNEL_REGISTRY.relative_to(PLUGIN_ROOT)
    return json.loads(registry.read_text(encoding="utf-8"))["$events"]["protocol"]


# Every declared `Record` by its kind, which names one shape.
RECORDS: dict = {}


class Record[RecordValue: Mapping[str, object]]:
    """One kind of JSON object Leaf keeps outside a page's log and document, such as
    a page's drafts, a claim or a session's lifecycle.

    Each kind is declared once, beside the module that owns it, whose functions are
    its only writers, and `schema` declares the object. Leaf alone writes these files,
    and the hooks that read several of them must not load a schema engine, so
    nothing validates a record whole while Leaf runs; the suite checks every record
    a test writes against its schema instead (`tests/conftest.py`).

    Every installed Leaf on the machine shares the state home, any of them may serve
    a page, and the worktrees writing them are each on their own commit. So each
    shape of a kind has files of its own: a record a reader names `drafts.json` is
    stored with its `since` before the suffix (`file`), which numbers the kind's
    shapes apart from the page protocol, so a bump leaves the record where it was
    (`layer-registry.md`, "Page protocol", says when `since` moves, which the
    browser build checks against every kind in `RECORDS`). A Leaf
    reads and replaces only the files of its own shapes, and finds a record at
    another shape as it finds none; the record carries its `format`,
    `leaf-<kind>/<since>`, for whoever finds the file. No Leaf reads another shape's
    record, not even the keys two shapes share: carrying a record across shapes
    would bind every later shape to an earlier one's keys and their meanings, which
    the build could check only for the keys.

    A record that arbitrates between the Leaves on the machine, a page's claim with
    its session's lifecycle, a page's service or a grant, holds while a file of any shape of it stands (`others`), whatever that file
    says, as an owner of a kind this Leaf doesn't know does
    (`harness.owner_lives`): this Leaf refuses to act against it and names the
    repair. So the acts that end one end it at every shape: a session's end, a
    stop, a withdrawal and a takeover of the page. A session that ended or died
    under a Leaf of another shape leaves that shape's lifecycle standing, so its
    pages stay held for this Leaf until an agent's session takes each over with
    `leaf server start` or `leaf page claim`, as after a `sessions.SESSION` shape
    change; every refusal of a held page names a takeover. Of the rest,
    a drafts store of another shape holds the user's unsent words, which `page check`
    names for the agent to point the user at
    (`validation.command.other_version_drafts`). The layer
    record keeps one file (`layer-registry.md`, "Page protocol"). Every write
    replaces the file whole, so a file that is not JSON no Leaf wrote, and reading
    it raises, naming the file."""

    def __init__(self, kind: str, schema: dict, *, since: int):
        if kind in RECORDS:
            raise ValueError(f"two records declare the kind {kind}")
        RECORDS[kind] = self
        self.kind = kind
        self.schema = schema
        self.since = since

    @property
    def format(self) -> str:
        return f"leaf-{self.kind}/{self.since}"

    def file(self, path: Path) -> Path:
        """The file holding the record that `path` names at this shape: `path` with
        `@<since>` before its suffix. Every operation on a record's file, a removal,
        a watch or a stamp as well as a read or a write, names it so."""
        return path.with_name(f"{path.stem}@{self.since}{path.suffix}")

    def read(self, path: Path) -> RecordValue | None:
        """The record at `path`, less its `format`, or None where there is none of
        this shape, as where a hand edit left an object without its `format`."""
        stored = stored_record(self.file(path))
        if stored is None or stored.pop("format", None) != self.format:
            return None
        return cast(RecordValue, stored)

    def stored(self, value: RecordValue) -> dict:
        """`value` as `write` stores it, led by its `format`."""
        return {"format": self.format} | {
            name: item for name, item in value.items() if name != "format"
        }

    def encode(self, value: RecordValue) -> bytes:
        """The bytes `write` writes, for a writer that replaces several files at
        once (`file` names each)."""
        return json_bytes(self.stored(value))

    def write(self, path: Path, value: RecordValue) -> RecordValue:
        """Atomically replace the record at `path`, preserving a regular target's
        mode, and return `value` as `read` will."""
        target = self.file(path)
        replace_bytes([(target, self.encode(value), not target.is_symlink())])
        return value

    def remove(self, path: Path) -> None:
        """Remove the record at `path`, where there is one of this shape."""
        self.file(path).unlink(missing_ok=True)

    def remove_all(self, path: Path) -> None:
        """Remove the record at `path` at this shape and every other shape."""
        self.remove(path)
        for other in self.others(path):
            other.unlink(missing_ok=True)

    def glob(self, directory: Path, pattern: str = "*.json") -> list[Path]:
        """The path a reader names each record of this shape by, among those in
        `directory` whose names match `pattern`."""
        return [
            path.with_name(record_name(path.name))
            for path in directory.glob(self.file(directory / pattern).name)
        ]

    def others(self, path: Path) -> list[Path]:
        """The files holding the record that `path` names, or each record whose name
        matches it where it is a pattern, as `data/*.json`, at other shapes than this
        one: files this Leaf reads none of. Where `path` names one that arbitrates
        between the Leaves on the machine, their presence alone holds it (class
        docstring)."""
        return [
            other
            for other in sorted(path.parent.glob(f"{path.stem}@*{path.suffix}"))
            if record_since(other.name) not in (None, self.since)
        ]


# The name of a record's file (`Record.file`): the name a reader gives it, with
# `@<since>` before its suffix.
SHAPED = re.compile(r"(?P<stem>[^@/]+)@(?P<since>[0-9]+)(?P<suffix>(?:\.[^.@/]*)?)")


def record_name(name: str) -> str:
    """The name a reader gives the record whose file is named `name`
    (`Record.file`), or `name` where it names no record's file. The readings that
    classify a page directory's files by name read each file under this name, so a
    record of any shape counts as its kind does."""
    shaped = SHAPED.fullmatch(name)
    return name if shaped is None else shaped["stem"] + shaped["suffix"]


def record_since(name: str) -> int | None:
    """The `since` of the shape whose file is named `name` (`Record.file`), or None
    where it names no record's file."""
    shaped = SHAPED.fullmatch(name)
    return None if shaped is None else int(shaped["since"])


def stored_record(path: Path) -> dict | None:
    """The JSON object at `path`, or None where there is none. A reader takes a
    record through `Record.read`."""
    try:
        text = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return None
    try:
        stored = json.loads(text)
    except ValueError as error:
        raise ValueError(f"{path} is not a JSON record: {error}") from error
    return stored if isinstance(stored, dict) else None


def named_pages(stored: dict) -> list[Path]:
    """The page directories a record names: its `page`, or the `page` of each of
    its `batches`."""
    if "page" in stored:
        return [Path(stored["page"])]
    return [
        Path(batch["page"]) for batch in stored.get("batches", ()) if "page" in batch
    ]


def pages_gone(pages: list[Path]) -> bool:
    """Whether a record names pages and every one is gone.

    Nothing can answer a record once its pages are gone. Pages are usually deleted
    from outside Leaf, with a worktree or a scratch directory, so no Leaf process
    sees the moment; whoever next enumerates the record's directory retires it. A
    page this process can't stat, as behind a folder it may not read, stands; one
    whose path is missing is gone, though a volume unmounted under it would bring it
    back, since nothing tells the two apart. Its session takes the page again with
    `leaf server start`."""
    return bool(pages) and not any(page_stands(page) for page in pages)


def page_stands(page: Path) -> bool:
    """Whether a page directory is there, counting one this process can't stat as
    there: only its absence makes a page gone (`pages_gone`)."""
    try:
        return stat.S_ISDIR(page.stat().st_mode)
    except (FileNotFoundError, NotADirectoryError):
        return False
    except OSError:
        return True


def retire_if_gone(record: Record, path: Path) -> bool:
    """Remove the record of kind `record` at `path` once every page it names is
    gone, and say whether it went."""
    stored = record.read(path)
    if stored is None or not pages_gone(named_pages(stored)):
        return False
    record.remove(path)
    return True


def object_schema(required: dict, optional: dict | None = None) -> dict:
    """The JSON Schema of an open object with these properties, each in `required`
    required."""
    return {
        "type": "object",
        "properties": {**required, **(optional or {})},
        "required": list(required),
    }


def described(description: str, schema: dict) -> dict:
    """`schema` with its JSON Schema `description`, the one home of what a field
    means (the site's data-structures page renders it)."""
    return {"description": description} | {
        key: value for key, value in schema.items() if key != "description"
    }


STRING = {"type": "string"}
TIME = {"type": "string", "format": "date-time"}
