"""Dependency-free machine storage, the persisted record (`Record`) and the page
protocol that versions it (`kernel_protocol`), and the session lifecycle authority.

The standalone SessionEnd entry runs on system Python 3.9 without a managed
Leaf environment. One atomic record owns harness lifetime, generation, turn identity
and dated opening/ending evidence. Claims reference its generation; ending the
generation invalidates them without page discovery, page locks or claim rewrites.
Desktop instance unloading closes observations while retaining chat ownership.
A session's end removes the files nothing will read again (`_retire`).

This module alone says what phase a session's turn is in. Its stamps encode four:
no turn yet, open, closed and ended. Ending a session closes its turn too, and a
turn is open only once it has an id, so `turn_open` and `turn_closed` read a record
and a claim's view of it (`service.claim_reading`) alike, and `session_live` says
whether the generation may open another. Code that holds a record or a claim asks
these rather than reading its stamps. The page's served reading carries the claim's
turn and stamps under the record's names (`presence.presence`), so its
readers ask these too, and activity folds the stamps as dated evidence. Every
opening passes through `advance_turn`, which keeps the one rule the transitions
share: a turn id the record holds closed never reopens.

The session lock also serializes Codex transport reservation, making its
revision a compare-and-swap token for observations. Lock order is page then
session. Session transitions never acquire page locks or call an external harness;
only short state publications and reservations run under the session lock.
Storage replacement and cross-process locking are shared below the page model.
"""

from __future__ import annotations

import contextlib
import fcntl
import functools
import hashlib
import json
import os
import re
import secrets
import stat
import sys
import tempfile
import time
from collections.abc import Mapping
from datetime import datetime, timedelta
from pathlib import Path
from typing import TYPE_CHECKING, Generic, TypeVar, cast

if TYPE_CHECKING:
    from typing import TypeGuard

# Installation paths start at the plugin, independent of its instruction skills.
# Keep this locator dependency-free for standalone SessionEnd and cold hooks.
PLUGIN_ROOT = Path(__file__).resolve().parents[3]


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
    if not home.is_dir():
        home.mkdir(mode=0o700, parents=True, exist_ok=True)
    hold_mode(home, 0o700)
    return home


def hold_mode(path: Path, mode: int) -> None:
    """Give `path` exactly the permission bits `mode`, writing only when they
    differ, so a reader confined to reads, such as a sandboxed command, can still
    resolve a path whose mode already holds."""
    if stat.S_IMODE(path.stat().st_mode) != mode:
        path.chmod(mode)


# How long the status line may stand unrenewed while the agent works before a tool
# boundary reminds it, and how often a tool boundary checks.
STATUS_RENEWAL = timedelta(minutes=2)
# Its lifecycle outlives its instance while a claim reads it (`_retire`).
SESSION_SUFFIX = "lifecycle"
# Its hook and runtime observations (`SESSION_RUNTIME`).
RUNTIME_SUFFIX = "runtime"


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

    A `deadline`, a `time.monotonic()` reading, bounds the wait: a lock not taken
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
    while True:
        held = os.open(path, flags, 0o666)
        try:
            acquire(held, path, deadline)
            if still_named(held, path):
                break
            fcntl.flock(held, fcntl.LOCK_UN)
        except BaseException:
            os.close(held)
            raise
        os.close(held)
    try:
        yield held
    finally:
        fcntl.flock(held, fcntl.LOCK_UN)
        os.close(held)


def acquire(f, path: Path, deadline: float | None) -> None:
    """Take `f`'s exclusive lock, `f` a file or a descriptor, before `deadline`
    where one is given (`flocked`); a deadline already past takes no lock at all."""
    if deadline is None:
        fcntl.flock(f, fcntl.LOCK_EX)
        return
    while True:
        if time.monotonic() >= deadline:
            raise TimeoutError(f"{path} could not be acquired before the deadline")
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return
        except BlockingIOError:
            time.sleep(0.01)


def still_named(held: int, path: Path) -> bool:
    """Whether PATH still names the file the descriptor HELD was opened on.

    A shared path can change while a taker waits. Checking after acquisition lets
    it retry on the currently named inode before entering its transaction."""
    try:
        return os.path.samestat(os.fstat(held), os.stat(path))
    except FileNotFoundError:
        return False


def hooks_root(session_id: str) -> Path | None:
    """The root of the Leaf the session's hooks last ran (`record_hook_seen`), or
    None where no hook of the session has run."""
    record = session_runtime(session_id)
    root = record.get("root") if record else None
    return Path(root) if root else None


def hooks_run_here(session_id: str) -> bool:
    """Whether the session's hooks last ran this Leaf (`hooks_root`); no hook having
    run reads as no."""
    return hooks_root(session_id) == PLUGIN_ROOT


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
        is_git = (PLUGIN_ROOT / ".git").exists()
        self._follow_hooks = follow_hooks and not is_git
        self._dir: int | None = None
        self._venv: int | None = None
        with contextlib.suppress(FileNotFoundError):
            self._dir = os.open(PLUGIN_ROOT, os.O_RDONLY)
        if is_git:
            with contextlib.suppress(FileNotFoundError):
                self._venv = os.open(PLUGIN_ROOT / ".venv", os.O_RDONLY)

    def successor(self, session_id: str | None) -> Path | None:
        """The root of the copy that should now run this process for the session
        `session_id` names: another copy the session's hooks last ran (for a
        non-git copy that follows hooks), or else another copy standing at this
        one's path (`replaced`), or None while this copy stays."""
        if self._follow_hooks and session_id is not None:
            root = hooks_root(session_id)
            if (
                root is not None
                and root != PLUGIN_ROOT
                and os.access(root / "bin" / "leaf", os.X_OK)
            ):
                return root
        return PLUGIN_ROOT if self.replaced() else None

    def replaced(self) -> bool:
        """Whether another copy now stands at this copy's path: either `PLUGIN_ROOT`
        was replaced in place (Codex, Antigravity), or a git clone's `.venv` was
        removed in place (Pi). Between the two renames that replace a copy,
        `PLUGIN_ROOT` is absent and this returns False."""
        if not PLUGIN_ROOT.is_dir():
            return False
        if self._dir is not None and not still_named(self._dir, PLUGIN_ROOT):
            return True
        return self._venv is not None and not still_named(
            self._venv, PLUGIN_ROOT / ".venv"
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


def installed_protocol() -> int:
    """The protocol of the kernel registry on disk now. It moves past
    `kernel_protocol` when the checkout a long-running process loaded moves on under
    it, as a worktree's does when its branch is updated: the process still speaks the
    protocol it loaded, and the newer Leaf the session's hooks now run reads that
    process's leases as no one's (`leases.lease_speaks_here`)."""
    return json.loads(KERNEL_REGISTRY.read_text(encoding="utf-8"))["$events"][
        "protocol"
    ]


# Every declared `Record` by its kind, which names one shape.
RECORDS: dict = {}
_RecordValue = TypeVar("_RecordValue", bound=Mapping[str, object])


class Record(Generic[_RecordValue]):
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
    stored at `drafts@51.json` (`file`), where 51 is this kind's `since`, the page
    protocol at which its shape last changed, so a bump for anything else leaves the
    record where it was (`layer-registry.md`, "Page protocol", says when `since`
    moves, which the browser build checks against every kind in `RECORDS`). A Leaf
    reads and replaces only the files of its own shapes, and finds a record at
    another shape as it finds none; the record carries its `format`,
    `leaf-<kind>/<since>`, for whoever finds the file. No Leaf reads another shape's
    record, not even the keys two shapes share: carrying a record across shapes
    would bind every later shape to an earlier one's keys and their meanings, which
    the build could check only for the keys.

    A record that arbitrates between the Leaves on the machine, a page's claim with
    its session's lifecycle, a page's service or a grant, holds while a file of any shape of it stands (`others`), whatever that file
    says, as a lifetime of a kind this Leaf doesn't know does
    (`service.session_lives`): this Leaf refuses to act against it and names the
    repair. So the acts that end one end it at every shape: a session's end, a
    stop, a withdrawal and a takeover of the page. A session that ended or died
    under a Leaf of another shape leaves that shape's lifecycle standing, so its
    pages stay held for this Leaf until an agent's session takes each over with
    `leaf server start`, as after a `SESSION` shape change, which comes with a
    protocol bump; every refusal of a held page names that takeover. Of the rest,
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

    def read(self, path: Path) -> _RecordValue | None:
        """The record at `path`, less its `format`, or None where there is none of
        this shape, as where a hand edit left an object without its `format`."""
        stored = stored_record(self.file(path))
        if stored is None or stored.pop("format", None) != self.format:
            return None
        return cast(_RecordValue, stored)

    def stored(self, value: _RecordValue) -> dict:
        """`value` as `write` stores it, led by its `format`."""
        return {"format": self.format} | {
            name: item for name, item in value.items() if name != "format"
        }

    def encode(self, value: _RecordValue) -> bytes:
        """The bytes `write` writes, for a writer that replaces several files at
        once (`file` names each)."""
        return json_bytes(self.stored(value))

    def write(self, path: Path, value: _RecordValue) -> _RecordValue:
        """Atomically replace the record at `path`, preserving a regular target's
        mode, and return `value` as `read` will."""
        target = self.file(path)
        replace_bytes([(target, self.encode(value), not target.is_symlink())])
        return value

    def remove(self, path: Path) -> None:
        """Remove the record at `path`, where there is one of this shape."""
        self.file(path).unlink(missing_ok=True)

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
_TIME_OR_NONE = {"anyOf": [{"type": "null"}, TIME]}
SESSION = Record(
    "session",
    described(
        "One harness session's lifecycle, in the state home's "
        "`sessions/<digest>.lifecycle` (`session_file`): the lifetime it lives by, "
        "whether it has ended, and its current turn.",
        object_schema(
            {
                "id": described("The harness's own session id.", STRING),
                "generation": described(
                    "Replaced when a claim made before can no longer name this "
                    "lifetime.",
                    STRING,
                ),
                "ended": described(
                    "When the session ended, or null while it lives.", _TIME_OR_NONE
                ),
                "turn": described(
                    "The id of the session's latest turn, or null before its first.",
                    {"type": ["string", "null"]},
                ),
                "turn_opened": described(
                    "When the latest turn opened or was last renewed.", _TIME_OR_NONE
                ),
                "turn_closed": described(
                    "When the turn closed, or null while it is open.", _TIME_OR_NONE
                ),
                "revision": described(
                    "Incremented by every write (`write_session`).",
                    {"type": "integer", "minimum": 1},
                ),
                "provider": described(
                    "Whether the harness, rather than Leaf, names the turn.",
                    {"type": "boolean"},
                ),
                "lifetime": described(
                    "What keeps the session alive (`Harness.lifetime`), as "
                    "`service.session_lives` reads it: nothing yet, the process, a "
                    "background job's record, the Claude desktop app's record of the "
                    "session, a desktop Codex chat's native source "
                    "(`transcript_path`), or the App Server process an embedded "
                    "session's thread runs in.",
                    {
                        "anyOf": [
                            {"type": "object", "additionalProperties": False},
                            *(
                                object_schema({key: value})
                                | {"additionalProperties": False}
                                for key, value in (
                                    ("pid", {"type": "integer"}),
                                    ("app_server", {"type": "integer"}),
                                    ("job", STRING),
                                    ("app", STRING),
                                    ("chat", {"const": True}),
                                )
                            ),
                        ]
                    },
                ),
            },
            {
                "transcript_path": described(
                    "The native chat a desktop Codex lifetime stands on "
                    "(`chat_exists`).",
                    STRING,
                ),
            },
        ),
    ),
    since=65,
)


def session_lock_path(session_id: str) -> Path:
    return session_file(session_id, "delivery.lock")


# Separate from `SESSION` (`lifecycle`), whose file stamps invalidate page
# readings and whose revision acts as a turn compare-and-swap token.
SESSION_RUNTIME = Record(
    "session-runtime",
    described(
        "One harness session's hook and runtime observations, in the state home's "
        "`sessions/<digest>.runtime` (`session_file`): whether its hooks ran in this "
        "instance, the Leaf root its hooks last ran, the harness process its hooks "
        "module last ran in, the tool calls its PreToolUse hook already handled, when "
        "its tool boundaries last checked status lines, and the pages a hook pointed "
        "its open turn at.",
        object_schema(
            {},
            {
                "hooks": described(
                    "Whether the harness ran a Leaf hook in this instance.",
                    {"type": "boolean"},
                ),
                "root": described(
                    "The resolved root of the Leaf the session's hooks last ran.",
                    STRING,
                ),
                "module_pid": described(
                    "The harness process PID in which the session's Leaf module last "
                    "ran, or whose user Leaf told it didn't.",
                    {"type": "integer"},
                ),
                "tools": described(
                    "Recent tool_use_ids already handled by PreToolUse.",
                    {"type": "array", "items": STRING},
                ),
                "status_checked_at": described(
                    "POSIX seconds when a tool boundary last checked status lines.",
                    {"type": "number"},
                ),
                "pointed": described(
                    "Pages a hook handed the open turn by pointer, with the last log "
                    "position pointed at per page.",
                    object_schema(
                        {
                            "turn": STRING,
                            "opened": STRING,
                            "pages": {
                                "type": "object",
                                "additionalProperties": {"type": "integer"},
                            },
                        }
                    ),
                ),
            },
        ),
    ),
    since=66,
)


def session_runtime(session_id: str) -> dict | None:
    """The session's hook and runtime observations (`SESSION_RUNTIME`), or None
    where none stand."""
    return SESSION_RUNTIME.read(session_file(session_id, RUNTIME_SUFFIX))


def _write_runtime(session_id: str, record: dict) -> dict:
    return SESSION_RUNTIME.write(session_file(session_id, RUNTIME_SUFFIX), record)


def _retire_runtime_locked(session_id: str) -> None:
    """Drop per-instance runtime observations while keeping `root` so a resumed
    process's page servers still find the Leaf this session ran; removes the
    runtime record altogether when `root` is absent. The caller holds
    `session_lock_path`."""
    record = session_runtime(session_id)
    if record is None:
        return
    root = record.get("root")
    if not root:
        SESSION_RUNTIME.remove(session_file(session_id, RUNTIME_SUFFIX))
    elif record != {"root": root}:
        _write_runtime(session_id, {"root": root})


def record_hook_seen(session_id: str, root: Path = PLUGIN_ROOT) -> None:
    """Record in one check (and at most one write) that a Leaf hook ran for this
    session from `root`.

    An unchanged observation costs a single read and takes no lock. Updating
    replaces the runtime record atomically under the session lock."""
    resolved = str(root.resolve())
    existing = session_runtime(session_id)
    if (
        existing is not None
        and existing.get("hooks") is True
        and existing.get("root") == resolved
    ):
        return
    with flocked(session_lock_path(session_id)):
        current = session_runtime(session_id) or {}
        if current.get("hooks") is True and current.get("root") == resolved:
            return
        _write_runtime(session_id, {**current, "hooks": True, "root": resolved})


def hooks_ran(session_id: str) -> bool:
    """Whether the harness has run a Leaf hook for this session in this instance. A
    harness whose hooks can carry input carries it only where they run: a session
    launched without the plugin's hooks, with hooks disabled, or whose hooks read
    another state home never marks this one."""
    record = session_runtime(session_id)
    return bool(record and record.get("hooks"))


def mark_module(session_id: str, pid: int) -> None:
    """Record `pid` as the harness process in which the session's Leaf module last
    ran, or whose user Leaf told it didn't (`Harness.unloaded_module`)."""
    existing = session_runtime(session_id)
    if existing is not None and existing.get("module_pid") == pid:
        return
    with flocked(session_lock_path(session_id)):
        current = session_runtime(session_id) or {}
        if current.get("module_pid") == pid:
            return
        _write_runtime(session_id, {**current, "module_pid": pid})


def module_process(session_id: str) -> int | None:
    """The process `mark_module` last recorded for the session, if any."""
    record = session_runtime(session_id)
    return record.get("module_pid") if record else None


def first_hook_for_tool(session_id: str, tool_use_id: str | None) -> bool:
    """Whether this is the first of the session's hooks to run before the tool call
    `tool_use_id`, which it records if so; a hook that names no call is first.

    Claude Code runs a PreToolUse registration once for each of its `if` rules a
    command matches, all at once, and a command it cannot read matches all of
    them (`hooks/hooks.json`, measured at 2.1.310). It starts the call only once
    every one has exited, so the first does the hook's work for the others. The
    calls named last are kept, enough for a batch of calls whose hooks
    interleave."""
    if not tool_use_id:
        return True
    with flocked(session_lock_path(session_id)):
        current = session_runtime(session_id) or {}
        seen = list(current.get("tools") or ())
        if tool_use_id in seen:
            return False
        _write_runtime(session_id, {**current, "tools": [*seen[-15:], tool_use_id]})
    return True


def status_check_due(session_id: str) -> bool:
    """Whether a tool boundary of the session checks its pages' status lines now
    (`hook_transport.status_reminders`): at most once each `STATUS_RENEWAL`, so a
    tool hook that runs after every call reads the pages only that often. Here
    rather than beside the check, so a hook with nothing due imports no page
    model."""
    record = session_runtime(session_id)
    checked = record.get("status_checked_at") if record else None
    if checked is None:
        return True
    return time.time() - checked >= STATUS_RENEWAL.total_seconds()


def mark_status_checked(session_id: str, *, deadline: float | None = None) -> None:
    """Record when a tool boundary last checked the session's status lines
    (`status_check_due`). A session lock still held at `deadline` leaves the stamp
    unwritten so a hook never waits past its timeout."""
    try:
        with flocked(session_lock_path(session_id), deadline=deadline):
            current = session_runtime(session_id) or {}
            _write_runtime(session_id, {**current, "status_checked_at": time.time()})
    except TimeoutError:
        return


def pointed_pages(session_id: str, turn: str, opened: str) -> dict[str, int]:
    """The pages a hook pointed the turn `turn`, which opened at `opened`, at, each
    with the last log position it pointed at: none for a turn opened again since,
    whose prompt hands the input over anew."""
    record = session_runtime(session_id)
    entry = record.get("pointed") if record else None
    if entry is None or entry["turn"] != turn or entry["opened"] != opened:
        return {}
    return dict(entry["pages"])


def note_pointed(
    session_id: str,
    turn: str,
    opened: str,
    pages: dict[str, int],
    *,
    deadline: float,
) -> None:
    """Note that the session's turn `turn`, which opened at `opened`, was pointed
    at each page's input through the log position `pages` gives it, unless that turn
    has since ended or opened again (`session_record`). A session lock still held at
    `deadline` leaves the note unwritten, since a hook that waited on it could
    outlive its timeout and lose the pointer itself."""
    try:
        with flocked(session_lock_path(session_id), deadline=deadline):
            lifecycle = session_record(session_id)
            if (
                lifecycle is None
                or lifecycle["turn"] != turn
                or lifecycle["turn_opened"] != opened
            ):
                return
            current = session_runtime(session_id) or {}
            previous = current.get("pointed")
            noted = (
                previous["pages"]
                if previous is not None
                and previous["turn"] == turn
                and previous["opened"] == opened
                else {}
            )
            _write_runtime(
                session_id,
                {
                    **current,
                    "pointed": {
                        "turn": turn,
                        "opened": opened,
                        "pages": {**noted, **pages},
                    },
                },
            )
    except TimeoutError:
        return


def session_record(session_id: str) -> dict | None:
    """The session's lifecycle, or None for a session this Leaf has no record of,
    as for one a Leaf of another `SESSION` shape recorded."""
    return SESSION.read(session_file(session_id, SESSION_SUFFIX))


def write_session(record: dict) -> dict:
    return SESSION.write(
        session_file(record["id"], SESSION_SUFFIX),
        {**record, "revision": record["revision"] + 1},
    )


def session_live(record: dict | None) -> TypeGuard[dict]:
    """Whether the record names a session that has not ended, whose generation may
    still open turns and own claims."""
    return record is not None and record["ended"] is None


def turn_open(record: dict | None, turn_id: str | None = None) -> TypeGuard[dict]:
    """Whether the record's latest turn is open, and is `turn_id` where one is named.

    A record with no turn yet has none open, and an ended one closed its turn as it
    ended, so this reads a claim's view of the record as well as the record."""
    return (
        record is not None
        and record["turn"] is not None
        and record["turn_closed"] is None
        and turn_id in (None, record["turn"])
    )


def turn_closed(record: dict | None, turn_id: str | None = None) -> TypeGuard[dict]:
    """Whether the record's latest turn has closed, by a close or the session's end,
    and is `turn_id` where one is named. That id never reopens (`advance_turn`)."""
    return (
        record is not None
        and record["turn_closed"] is not None
        and turn_id in (None, record["turn"])
    )


def chat_exists(record: dict | None) -> bool:
    """Whether the native chat source validated by its hooks still exists.

    The canonical session record owns the source path; lifetime stores only the
    kind of owner. Codex preserves that source across instance unloads, moves it
    on archive and removes it on delete. Missing source evidence owns nothing.
    """
    source = record.get("transcript_path") if record else None
    return source is not None and Path(source).is_file()


def new_session(session_id: str, lifetime: dict) -> dict:
    return {
        "id": session_id,
        "generation": secrets.token_hex(16),
        "ended": None,
        "turn": None,
        "turn_opened": None,
        "turn_closed": None,
        "revision": 0,
        "provider": False,
        "lifetime": lifetime,
    }


def ensure_session(session_id: str, lifetime: dict) -> dict:
    """Claim into the active generation, or create a new lifetime after ending.

    Lifetime provenance is shared; native transcript evidence already published
    by a prompt is retained when the first page establishes its lifetime.
    """
    with flocked(session_lock_path(session_id)):
        record = session_record(session_id)
        if not session_live(record):
            record = new_session(session_id, lifetime)
            record.update(turn=secrets.token_hex(8), turn_opened=now_iso())
        elif record["lifetime"] == lifetime:
            return record
        elif not record["lifetime"]:
            record = {**record, "lifetime": lifetime}
        else:
            record = new_session(session_id, lifetime)
            record.update(turn=secrets.token_hex(8), turn_opened=now_iso())
        return write_session(record)


def renew_turn(record: dict) -> dict:
    """Renew the open turn of `record`, a trusted prompt or tool observation, under
    the caller's session lock: `turn_opened` dates its last renewal."""
    return write_session({**record, "turn_opened": now_iso()})


def advance_turn(
    session_id: str,
    turn_id: str | None,
    *,
    running: bool,
    observed_at: str | None = None,
) -> dict | None:
    """Publish a turn observation under the caller's session lock, or return None
    where the record refuses it.

    Every opening passes through here, so this holds the rule the openings share: a
    turn id the record holds closed never reopens. Unknown-id harnesses reuse their
    open turn and mint a new identity after its ending. Callback callers validate the
    existing identity before calling this; prompts and guarded provider starts
    introduce a known replacement. A provider transcript observation supplies
    its own timestamp so reading old evidence does not renew its lifetime.
    """
    record = session_record(session_id)
    if record is None:
        record = new_session(session_id, {})
    if not session_live(record):
        return None
    if running:
        if turn_id is not None and turn_closed(record, turn_id):
            return None
        provider = turn_id is not None or record["provider"]
        if turn_id is None:
            turn_id = record["turn"] if turn_open(record) else secrets.token_hex(8)
        if turn_id == record["turn"]:
            return record
        record = {
            **record,
            "turn": turn_id,
            "turn_opened": observed_at or now_iso(),
            "turn_closed": None,
            "provider": provider,
        }
    else:
        if turn_id is not None and turn_id != record["turn"]:
            return None
        record = {**record, "turn_closed": observed_at or now_iso()}
    return write_session(record)


def open_session_turn(session_id: str) -> dict | None:
    """Open the session's turn for an explicit reader acknowledgement
    (`delivery_ack.receive_delivery`). A provider names its own turns, so this opens
    none of a provider's but the one it holds open: a late consumer or callback
    can't restart a turn the harness ended. One after the session's files retired
    starts a generation no claim names."""
    with flocked(session_lock_path(session_id)):
        record = session_record(session_id)
        if record is not None and record["provider"] and not turn_open(record):
            return None
        return advance_turn(session_id, None, running=True)


def start_session_turn(
    session_id: str, turn_id: str, expected: dict | None
) -> dict | None:
    """Adopt a provider start result only if its request still owns this epoch."""
    with flocked(session_lock_path(session_id)):
        current = session_record(session_id)
        if current != expected:
            # The provider may run its synchronous prompt hook before replying
            # to turn/start. That exact publication is the successful adoption,
            # not a competing turn; no identity or revision is rewritten here.
            if (
                current
                and expected
                and current["generation"] == expected["generation"]
                and current["provider"]
                and turn_open(current, turn_id)
            ):
                return current
            return None
        return advance_turn(session_id, turn_id, running=True)


def prompt_turn(session_id: str, turn_id: str | None = None) -> dict | None:
    """A synchronous prompt starts/resumes the harness's generation before claims:
    it renews the open turn it names, or the open turn where it names none, and
    otherwise opens a turn."""
    with flocked(session_lock_path(session_id)):
        record = session_record(session_id)
        if record is not None and not session_live(record):
            record = write_session(new_session(session_id, {}))
        if turn_open(record, turn_id):
            return renew_turn(record)
        return advance_turn(session_id, turn_id, running=True)


def close_session_turn(
    session_id: str,
    turn_id: str | None = None,
    *,
    expected: dict | None | object = ...,
    ended_at: float | None = None,
) -> bool:
    """Close the session's turn. `ended_at` is when the harness saw the turn end, in
    POSIX seconds, for a close that reaches here later: a turn a prompt opened or
    renewed since then is a newer one, which an unnamed close must not end, and a
    turn already closed keeps the close it has."""
    with flocked(session_lock_path(session_id)):
        record = session_record(session_id)
        if (
            not session_live(record)
            or (expected is not ... and record != expected)
            or (
                ended_at is not None
                and (
                    turn_closed(record)
                    or (
                        record["turn_opened"] is not None
                        and datetime.fromisoformat(record["turn_opened"]).timestamp()
                        > ended_at
                    )
                )
            )
        ):
            return False
        return advance_turn(session_id, turn_id, running=False) is not None


def acting_turn(claim: dict | None, session: str | None) -> str | None:
    """The turn a write of `session` acts in on a page held by `claim`: the claim's
    turn; None for a write of a session that doesn't hold the page. A command acts in
    the session's turn whoever ran it, a subagent the session spawned included."""
    if claim is None or session is None or claim["id"] != session:
        return None
    return claim["turn"]


def end_session(session_id: str) -> None:
    """End one generation with no page discovery or page-lock acquisition.

    Claims referencing it become inactive by this one atomic write. A later
    synchronous prompt or claim creates a new generation and cannot revive them,
    though while that generation runs the session may still record on such a page
    what its task took or answered there (`service.claim_names_session`).
    Capability files are observations, not lifecycle authority, and retire here.
    A session that left no file, as most sessions of a harness Leaf is installed
    in never use it, has nothing to end and is left without one.
    """
    if not session_id or not _session_paths(session_id):
        return
    with flocked(session_lock_path(session_id)):
        _end_session(session_id)


def _end_session(session_id: str) -> None:
    """Publish the ending while the caller holds the session lock."""
    if record := session_record(session_id):
        ended = now_iso()
        write_session({**record, "ended": ended, "turn_closed": ended})
    _retire(session_id)


def _session_paths(session_id: str) -> list[Path]:
    """Every file and directory in the state home's `sessions/` that belongs to the
    session (`session_file`), its records of every shape among them
    (`Record.file`)."""
    return list(sessions_home().glob(f"{session_key(session_id)}[.@]*"))


def _retire(session_id: str) -> None:
    """Remove what an ended session no longer needs, under its lock.

    While a claim names the session, the records that claim reads stay: its page
    shows the session's turn from the lifecycle; only the observations that end
    with it go. Once none does, every unlocked file goes, whichever Leaf wrote it:
    a session's files serve only that session, so its end retires its records of
    every shape. A wait lease stays while
    its watch is still running:
    a lease taker checks the name it locked (`leases.take_lease`), so none starts on
    a file removed under it, and a taker of the session lock held here does the same
    (`flocked`). A failed takeover that restores a claim naming the session after
    this finds it ended either way. Directories, such as a Codex task's delivery
    records, are their owner's to retire."""
    if held_claims(session_id):
        _retire_runtime_locked(session_id)
        return
    lock = session_lock_path(session_id)
    for path in _session_paths(session_id):
        if path != lock and not path.is_dir():
            _unlink_unheld(path)
    lock.unlink(missing_ok=True)


def _unlink_unheld(path: Path) -> None:
    try:
        held = os.open(path, os.O_RDONLY)
    except FileNotFoundError:
        return
    try:
        fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if still_named(held, path):
            path.unlink(missing_ok=True)
    except BlockingIOError:
        pass
    finally:
        os.close(held)


def end_harness_instance(session_id: str) -> None:
    """End a process-backed session, or suspend an instance its owner outlives.

    Desktop unloads an idle Codex instance while its chat remains available to
    resume or receive queued input, and the App Server an embedded host such as
    leaf.page's container drives unloads an idle thread the host resumes for its
    next input. A Claude Code background job's daemon retires the job's worker
    between sittings and resumes the job on its next prompt, and the Claude
    desktop app stops a session's process to update and resumes it when the user
    opens the session. Each lifetime but a pid names
    such an owner, so its claims keep their generation while that owner lives
    (`service.session_lives`); the instance's end closes only turn and hook
    observations.
    """
    if not session_id or not _session_paths(session_id):
        return
    with flocked(session_lock_path(session_id)):
        record = session_record(session_id)
        if record and record["lifetime"] and "pid" not in record["lifetime"]:
            if not turn_closed(record):
                advance_turn(session_id, record["turn"], running=False)
            _retire_runtime_locked(session_id)
            return
        _end_session(session_id)


CLAIM = Record(
    "claim",
    described(
        "The session that receives a page's updates, in the state home's "
        "`claims/<page key>.json` (`service.claim_path`).",
        object_schema(
            {
                "page": described("The page directory.", STRING),
                "ts": described("When the claim was published.", TIME),
                "id": described("The claimant session (`state.SESSION`).", STRING),
                "generation": described(
                    "The generation of the session this claim names.", STRING
                ),
                "acquisition": described(
                    "This publication's own identity (`same_claim`).", STRING
                ),
                "harness": described("The claimant's `Harness.name`.", STRING),
                "agent": described("The name the claimant shows.", STRING),
                "cwd": described("The claimant's working directory.", STRING),
            },
            {
                "messaged_ending": described(
                    "The turn ending after which input last messaged the session "
                    "(`note_messaged`).",
                    STRING,
                )
            },
        ),
    ),
    since=13,
)


def claims_home() -> Path:
    """The state home's `claims/`, resolved, as notifications name it: each page's
    claim payload (`service.claim_path`), and each session's locators
    (`session_claims`)."""
    return state_home().resolve() / "claims"


def session_claims(session_id: str) -> Path:
    """This session's discovery locators; payloads remain canonical by page."""
    return claims_home() / session_file(session_id, "claims").stem


def held_claims(session_id: str) -> list[Path]:
    """The session's locators whose claim payloads name it on a page that still
    stands.

    A payload naming the session on a page that is gone is retired here with its
    locator (`retire_claim`). A locator whose payload is missing or names another
    session stays: it may be one `service.publish_claim` has prepared and not yet
    committed."""
    held = []
    for locator in CLAIM.glob(session_claims(session_id)):
        payload = locator.parent.parent / locator.name
        stored = CLAIM.read(payload)
        if stored is None or stored.get("id") != session_id:
            continue
        if pages_gone(named_pages(stored)):
            retire_claim(payload, stored)
        else:
            held.append(locator)
    return held


def standing_claims() -> list[Path]:
    """Every claim payload of this shape on this machine whose page still stands,
    retiring those whose page is gone (`retire_claim`)."""
    standing = []
    for payload in CLAIM.glob(claims_home()):
        stored = CLAIM.read(payload)
        if stored is not None and pages_gone(named_pages(stored)):
            retire_claim(payload, stored)
        else:
            standing.append(payload)
    return standing


def claims_lock() -> Path:
    """The lock under which a claim's payload and its locator change together:
    publication (`service.publish_claim`), removal and retirement. It is taken
    last, after any page or session lock, and nothing else is taken under it."""
    return state_home().resolve() / "claims.lock"


def remove_claim(payload: Path) -> None:
    """Remove a page's claim payload and the locator its claimant holds for it."""
    with flocked(claims_lock()):
        _drop_claim(payload, CLAIM.read(payload))


def retire_claim(payload: Path, stored: dict) -> None:
    """Remove the claim `stored`, read from `payload`, of a page that is gone.

    No page lock guards a page that is gone, and the path could be made a page
    again and claimed between the reading and the removal, so the claim goes only
    if it is still the one that was read under the lock every publication takes."""
    with flocked(claims_lock()):
        if CLAIM.read(payload) == stored:
            _drop_claim(payload, stored)


def _drop_claim(payload: Path, stored: dict | None) -> None:
    CLAIM.remove(payload)
    if stored is not None:
        drop_locator(stored["id"], CLAIM.file(payload).name)


def drop_locator(session_id: str, name: str) -> None:
    """Remove a session's locator, and its partition once that holds no other.
    The caller holds the claims lock."""
    partition = session_claims(session_id)
    (partition / name).unlink(missing_ok=True)
    with contextlib.suppress(OSError):
        partition.rmdir()


def worker_tool_batch(harness: str, payload: dict) -> bool:
    """A Claude Code subagent's batch, which names its parent's session and the
    subagent (`agent_id`), but receives none of that session's input: the main
    session owns its delivery and passes a subagent what it needs. Both the
    standalone gate and the full hook skip it."""
    return (
        harness == "claude-code"
        and payload.get("hook_event_name") == "PostToolBatch"
        and bool(payload.get("agent_id"))
    )


def main() -> None:
    payload = json.load(sys.stdin)
    if payload.get("hook_event_name") == "SessionEnd":
        end_harness_instance(payload.get("session_id") or "")


if __name__ == "__main__":
    # `bin/leaf` asks this before starting uv for a hook registered `--if-claimed`,
    # with -S, so no site packages load. A hook it skips takes about 25 ms in
    # place of about 70 for starting the package (measured on macOS). Only status
    # 3 skips the hook; any failure runs it whole.
    if len(sys.argv) == 3 and sys.argv[1] == "hook-gate":
        payload = json.load(sys.stdin)
        harness = sys.argv[2]
        if worker_tool_batch(harness, payload):
            sys.exit(3)
        sid = payload.get("session_id") or payload.get("conversationId") or ""
        if held_claims(sid):
            sys.exit(0)
        if harness == "antigravity":
            event = payload.get("hookEventName") or payload.get("hook_event_name")
            print('{"decision":"allow"}' if event == "Stop" else "{}")
        sys.exit(3)
    main()
