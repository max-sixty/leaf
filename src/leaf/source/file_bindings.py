"""Explicit page grants for editing existing local text files.

Only the trusted CLI chooses a path; browser requests name a binding. The file
remains the authority, outside page revisions and the semantic event log. A
revision names the path the grant records and the exact bytes. Saves preserve LF/CRLF and
permission bits, and serialize across Leaf processes and pages through a target lock.
The comparison plus atomic replacement is not an OS compare-and-swap: an unrelated
writer which ignores this lock can still race the final comparison and replacement.
Symlinks introduced after binding are refused rather than followed to another file.

The page's `files.json` names the file of every binding: one inside the page's own
directory by its path from there, so the grant moves with the page, a copied page edits
its own copy, and a published page's files resolve wherever its directory is restored;
and every other file by its canonical absolute path. Anyone who writes the page can
write that record, so it grants a file outside the directory only where this machine's
own record says the page was given it. That one is under the state home, keyed by the
page as its connections are (`http_connections.py`), so copying a page grants its copy
none of these, and `leaf page state` says which file the copy still names
(`granted_files`).

A binding the page lacks, as in a copied page or the unbound worked example, is a
designed state rather than a fault: a read answers it as no file, so the browser's
console stays clean, and only a save against it refuses. Unbinding withdraws one
grant under the same page lock as reads and saves, leaving the file itself intact.

The browser names each file by its label (`labels`): its path below the deepest
folder holding every file the page binds, so several files read as one tree and a
single file as its name, and no label spells out a host path.

The page's reading stamps each bound file (`bound_paths`), so the news token moves
and the page's watchers wake when a bound file does, and a state answer carries each
binding's label (`bound_files`), an unreadable file's included.

Each binding is also one of the page's data sources, read as `read_bound` reads it
(`data.file_sources`), so a widget shows the file by binding its id as it would any
source, with no editor on the page. The source's run moves with every write, which
names the binding that moved to an editor that reads the file itself.
"""

import hashlib
import os
import re
import shlex
from collections import Counter
from contextlib import contextmanager
from pathlib import Path
from stat import S_ISREG

from leaf.base.files import file_stamp
from leaf.base.leases import page_locked
from leaf.base.locations import canonical_path, path_lock
from leaf.base.refusals import Refused
from leaf.base.schema import FILE_BINDINGS_FILE, HTML_NAME
from leaf.base.state import (
    STRING,
    Record,
    described,
    object_schema,
    page_key,
    replace_bytes,
    state_home,
)

BINDINGS = Record(
    "file-bindings",
    described(
        "The local text files a page may edit, in its `files.json`, and which of "
        "those outside its directory this machine gave it, in the state home's "
        "`file-bindings/`.",
        object_schema(
            {
                "bindings": described(
                    "Each binding id's file: its path from the page directory where it "
                    "lies inside it, and its canonical absolute path otherwise.",
                    {"type": "object", "additionalProperties": STRING},
                )
            }
        ),
    ),
    since=50,
)

MAX_FILE_BYTES = 256 * 1024
BINDING_ID = re.compile(HTML_NAME)


class FileBindingError(Refused):
    """A file access this page's grants do not allow, or the file refuses."""


class FileAccessError(FileBindingError):
    """A bound file the system wouldn't let Leaf reach just now, whatever its bytes,
    such as one it may not read: unlike a refusal of the bytes themselves, the same
    file may read the next time (`data.file_sources`)."""


class StaleFileError(FileBindingError):
    def __init__(self, current: dict):
        super().__init__("The file changed since this editor read it.")
        self.current = current


@contextmanager
def _pathless():
    """Refuse a failed file access in words that keep OS paths out."""
    try:
        yield
    except OSError as error:
        reason = error.strerror or "filesystem operation failed"
        raise FileAccessError(f"Could not access the bound file: {reason}.") from error


@contextmanager
def _access(page_dir: Path):
    """Serialize browser file access and keep OS paths out of its refusals."""
    with _pathless(), page_locked(page_dir):
        yield


def _host_record(page_dir: Path) -> Path:
    """Where this machine keeps the page's grants of files outside its directory."""
    return state_home() / "file-bindings" / f"{page_key(page_dir)}.json"


def _grants(record: Path) -> dict[str, str]:
    """The grants `record` holds, the page's own or this machine's."""
    stored = BINDINGS.read(record)
    return stored["bindings"] if stored else {}


def _regrant(page_dir: Path, binding: str, path: Path | None) -> None:
    """Record `binding` as naming the file at `path`, or no file, and this machine's
    word for a file outside the page's directory."""
    root = canonical_path(page_dir)
    inside = path is not None and path.is_relative_to(root)
    host = _host_record(page_dir)
    host.parent.mkdir(mode=0o700, exist_ok=True)
    for record, kept in (
        (host, None if inside else path),
        (page_dir / FILE_BINDINGS_FILE, path.relative_to(root) if inside else path),
    ):
        grants = _grants(record)
        if kept is None:
            grants.pop(binding, None)
        else:
            grants[binding] = str(kept)
        BINDINGS.write(record, {"bindings": grants})


def _validate_binding(binding: str) -> None:
    if not isinstance(binding, str) or not BINDING_ID.fullmatch(binding):
        raise FileBindingError(
            "Binding id must start with a lowercase letter and use lowercase letters, digits or -."
        )


def _named(page_dir: Path) -> dict[str, tuple[Path, bool]]:
    """The file the page's record names for each binding, and whether the page may have
    it: any in its directory, and another only where this machine gave it that one."""
    own = _grants(page_dir / FILE_BINDINGS_FILE)
    if not own:
        return {}
    given = _grants(_host_record(page_dir))
    # A path from the page directory resolves against where the directory is now.
    root = canonical_path(page_dir)
    named = {
        binding: Path(os.path.normpath(root / raw))
        for binding, raw in sorted(own.items())
    }
    return {
        binding: (path, path.is_relative_to(root) or given.get(binding) == str(path))
        for binding, path in named.items()
    }


def bound_paths(page_dir: Path) -> dict[str, Path]:
    """Each binding's granted path, by binding.

    Read without the page lock, by the page's reading and its watchers. The trusted
    CLI writes canonical paths atomically; an unreadable grants record fails its
    read rather than disabling freshness tracking."""
    return {binding: path for binding, (path, may) in _named(page_dir).items() if may}


def labels(paths: dict[str, Path]) -> dict[str, str]:
    """Each bound file's name in the browser: its path below the deepest folder
    holding them all. Where only the filesystem's root holds them all, the path from
    there would spell out the host's, so each takes the fewest trailing parts of its
    path that tell it from every other file the page binds. Bindings of one file share
    its name. The state answer and every read and save ask this, so its work grows
    with the files and the depth of their paths, never with their pairs."""
    if not paths:
        return {}
    folder = Path(os.path.commonpath([path.parent for path in paths.values()]))
    if folder != Path(folder.anchor):
        return {
            binding: path.relative_to(folder).as_posix()
            for binding, path in paths.items()
        }
    # How many of the page's files end in each run of trailing parts.
    endings = Counter(
        path.parts[-count:]
        for path in set(paths.values())
        for count in range(1, len(path.parts))
    )

    def trailing(path: Path) -> str:
        for count in range(1, len(path.parts)):
            if endings[path.parts[-count:]] == 1:
                return "/".join(path.parts[-count:])
        return path.name

    return {binding: trailing(path) for binding, path in paths.items()}


def bound_files(page_dir: Path) -> dict[str, dict[str, str]]:
    """Each binding's label (`labels`)."""
    return {
        binding: {"label": label}
        for binding, label in labels(bound_paths(page_dir)).items()
    }


def granted_files(page_dir: Path) -> dict[str, dict[str, str]]:
    """Each binding's label, the name the page shows for it (`labels`), and the path
    it grants, for the agent: `leaf page state` reports them under the served state's
    name, `files`, with the path the browser never gets. A file the page names and
    hasn't been given, as a copied page's is, has an `error` that says how to give it."""
    named = _named(page_dir)
    shown = labels({binding: path for binding, (path, may) in named.items() if may})
    files = {}
    for binding, (path, may) in named.items():
        files[binding] = {"path": str(path)}
        if may:
            files[binding]["label"] = shown[binding]
        else:
            give = shlex.join(
                ["leaf", "file", "bind", str(page_dir), binding, str(path)]
            )
            files[binding]["error"] = (
                f"this page hasn't been given this file; `{give}` gives it"
            )
    return files


def _target(page_dir: Path, binding: str) -> tuple[Path, str] | None:
    """The binding's file and label, or None where the page binds no such file."""
    _validate_binding(binding)
    paths = bound_paths(page_dir)
    if binding not in paths:
        return None
    return paths[binding], labels(paths)[binding]


def _read(path: Path) -> bytes:
    return _read_stat(path)[0]


def _read_stat(path: Path) -> tuple[bytes, os.stat_result]:
    """The file's bytes and what the filesystem says of the file they were read from,
    from one descriptor, so the two name one version of it."""
    if path.resolve() != path:
        raise FileBindingError(
            "The bound file path now contains a symlink; bind it again."
        )
    # O_NONBLOCK lets a file replaced by a FIFO refuse instead of waiting forever.
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as stream:
        stat = os.fstat(stream.fileno())
        if not S_ISREG(stat.st_mode):
            raise FileBindingError("The bound path is not a regular file.")
        return stream.read(MAX_FILE_BYTES + 1), stat


def _snapshot(page_dir: Path, path: Path, raw: bytes, label: str) -> dict:
    """The file as the browser reads it: its label, its text with LF line endings,
    and the revision a save names, a digest of the bytes and of the path the page's
    grant records, its path from the page directory where it lies inside it. So a
    copy of the page, as a host restores it elsewhere, reads its copy of the file
    under the same revision, and binding another file moves it."""
    if len(raw) > MAX_FILE_BYTES:
        raise FileBindingError("File exceeds the 256 KiB limit.")
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as error:
        raise FileBindingError("File must be UTF-8 text.") from error
    if any(ord(char) < 32 and char not in "\t\r\n" for char in text):
        raise FileBindingError("File contains binary control characters.")
    newline = "CRLF" if "\r\n" in text else "LF"
    normalized = text.replace("\r\n", "\n")
    if "\r" in normalized or (newline == "CRLF" and "\n" in text.replace("\r\n", "")):
        raise FileBindingError("File has mixed or unsupported line endings.")
    home = canonical_path(page_dir)
    granted = path.relative_to(home) if path.is_relative_to(home) else path
    revision = hashlib.sha256(os.fsencode(granted) + b"\0" + raw).hexdigest()
    return {"label": label, "text": normalized, "revision": revision}


def bind_file(page_dir: Path, binding: str, file: Path) -> dict:
    """Grant this page read/write access to one existing text file, by its canonical
    path (`locations.canonical_path`), the one its watchers hear about and every
    page's save of it locks, whichever spelling named it. Returns the grant: the
    binding, the path, the label the browser shows for it and the file's size in
    bytes as bound.

    The author named the path, so a path the system cannot reach or read is refused
    in the system's own words, path included. The page's own storage failing is a
    fault."""
    _validate_binding(binding)
    try:
        path = canonical_path(file.expanduser(), strict=True)
    except OSError as error:
        raise FileBindingError(str(error)) from error
    if path == BINDINGS.file(page_dir / FILE_BINDINGS_FILE).resolve():
        raise FileBindingError("A page cannot edit its own file access grants.")
    with page_locked(page_dir):
        try:
            raw = _read(path)
        except OSError as error:
            raise FileBindingError(str(error)) from error
        # Refuse a file the editor could not hold before granting it.
        _snapshot(page_dir, path, raw, path.name)
        _regrant(page_dir, binding, path)
        label = labels(bound_paths(page_dir))[binding]
    return {"binding": binding, "path": str(path), "label": label, "bytes": len(raw)}


def unbind_file(page_dir: Path, binding: str) -> dict:
    """Withdraw one grant, including for browser buffers read before this call. The
    user withdraws it from every Leaf, so the records a Leaf of another shape keeps
    go whole, since this Leaf can't read which grants they hold (`state.Record`)."""
    _validate_binding(binding)
    with page_locked(page_dir):
        _regrant(page_dir, binding, None)
        for record in (page_dir / FILE_BINDINGS_FILE, _host_record(page_dir)):
            for other in BINDINGS.others(record):
                other.unlink(missing_ok=True)
    return {"binding": binding, "bound": False}


def clear_bindings(page_dir: Path) -> None:
    """Remove every grant this machine keeps for `page_dir`, across record shapes."""
    BINDINGS.remove_all(_host_record(page_dir))


def observed(path: Path) -> tuple:
    """What the page knows of a bound file without reading it, which its news
    (`page_inputs`), the cache of its source and the source's run (`data.file_sources`)
    all read, so a change one of them sees, all of them see: its stamp with its change
    time (`file_stamp`'s `changed`), since anyone may change the file's permissions or
    put back its modification time, and whether its path still names it without a
    symlink, which a read refuses (`_read`)."""
    try:
        direct = path.resolve() == path
    # Python 3.12 refuses a symlink loop with RuntimeError.
    except (OSError, RuntimeError):
        direct = False
    return file_stamp(path, changed=True), direct


def read_bound(page_dir: Path, path: Path, label: str) -> tuple[dict, os.stat_result]:
    """The file at `path`, one `bound_paths` gives, as `read_file` reads it, and what
    the filesystem says of the version the bytes came from. It takes no page lock, as
    the page's reading reads the grants without one (`data.read_data`): a save replaces
    the file whole, so a read sees one version or the other."""
    with _pathless():
        raw, stat = _read_stat(path)
        return _snapshot(page_dir, path, raw, label), stat


def read_file(page_dir: Path, binding: str) -> dict | None:
    """Read the current file, never a cached document or browser buffer; None where
    the page binds no file under this id."""
    with _access(page_dir):
        target = _target(page_dir, binding)
        if target is None:
            return None
        path, label = target
        return _snapshot(page_dir, path, _read(path), label)


def save_file(page_dir: Path, binding: str, posted: dict) -> dict:
    """Compare and atomically replace one file; acknowledge exactly these bytes."""
    if set(posted) != {"revision", "text"} or not all(
        isinstance(posted[name], str) for name in ("revision", "text")
    ):
        raise FileBindingError("Save requires only revision and text strings.")
    if not re.fullmatch(r"[0-9a-f]{64}", posted["revision"]):
        raise FileBindingError("Invalid file revision.")
    with _access(page_dir):
        target = _target(page_dir, binding)
        if target is None:
            raise FileBindingError(
                f"No file is bound as {binding!r}. Run `leaf file bind` to choose one."
            )
        path, label = target
        with path_lock(path):
            before = _read(path)
            current = _snapshot(page_dir, path, before, label)
            if posted["revision"] != current["revision"]:
                raise StaleFileError(current)
            text = posted["text"]
            if "\r" in text:
                raise FileBindingError("Editor text must use LF line endings.")
            raw = (
                text.replace("\n", "\r\n").encode()
                if b"\r\n" in before
                else text.encode()
            )
            submitted = _snapshot(page_dir, path, raw, label)
            # Recheck path identity and contents immediately before replacement.
            latest = _snapshot(page_dir, path, _read(path), label)
            if latest["revision"] != current["revision"]:
                raise StaleFileError(latest)
            replace_bytes([(path, raw, True)])
            return submitted
