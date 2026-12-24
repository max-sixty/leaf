"""Standalone `bin/leaf` CLI runner and lightweight on-disk page I/O for `leaf_dev`.

Provides canonical repository/state paths, JSON-derived kernel/registry facts, POSIX
locking and atomic writes, and direct JSON/JSONL readers for page logs, observations,
layers, local packages, and content-addressed media so developer tooling does not
import `src/leaf/` internals. Operations that depend on server semantics (page state,
init, stamp, stop, package linting) go through `bin/leaf` via `run_leaf_cli` /
`leaf_json`.
"""

from __future__ import annotations

import contextlib
import fcntl
import functools
import gzip
import hashlib
import json
import os
import re
import stat
import subprocess
import tempfile
from collections.abc import Iterable, Iterator, Mapping
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

import click

# Plugin root resolved from this module so `launcher()` still reaches this checkout's
# `bin/leaf` even when a test overrides `leaf_dev.ROOT` to a scratch checkout.
PLUGIN_ROOT = Path(__file__).resolve().parents[2]
ASSETS = PLUGIN_ROOT / "browser"
BUNDLED_PACKAGES = PLUGIN_ROOT / "packages"
DEFAULT_PACKAGE = BUNDLED_PACKAGES / "default"
KERNEL = PLUGIN_ROOT / "dist" / "kernel"
KERNEL_REGISTRY = ASSETS / "runtime" / "kernel-registry.json"

EVENTS_FILE = "events.jsonl"
LAYER_FILE = "layer.json"
PACKAGES_DIR = "package-copies"
OBSERVATIONS_FILE = "observations.jsonl"
OBSERVATIONS_ARCHIVE_DIR = "observations"
MEDIA_DIR = "media"
MEDIA_DIGEST = 16
MEDIA_TYPES: dict[str, str] = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".ogg": "audio/ogg",
    ".wav": "audio/wav",
}

CLAUDE_CODE = "claude-code"
CODEX = "codex"
ANTIGRAVITY = "antigravity"
IDENTITY_VARIABLES = (
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_PID",
    "CLAUDE_JOB_DIR",
    "CLAUDE_CODE_HOST_SESSION_ID",
    "LEAF_SESSION_ID",
    "CODEX_THREAD_ID",
    "PI_SESSION_ID",
    "LEAF_PI_PID",
    "ANTIGRAVITY_CONVERSATION_ID",
    "ANTIGRAVITY_AGENT",
    "ANTIGRAVITY_LS_ADDRESS",
    "ANTIGRAVITY_CSRF_TOKEN",
    "ANTIGRAVITY_AGENTAPI_EXE",
    "ANTIGRAVITY_APP_DATA_DIR",
    "LEAF_AGENT",
)
NUDGE_OPENING = "leaf wake: "
INLINE_OPENING = (
    "Leaf has new input for your turn. Read this complete delivery before answering."
)
BROWSER_EXECUTABLE_VAR = "LEAF_BROWSER_EXECUTABLE"
RENDER_VIEWPORT_VAR = "LEAF_RENDER_VIEWPORT"
PATH_LOCKS = Path("/tmp") / f"leaf-path-locks-{os.getuid()}"

_SHAPED = re.compile(r"(?P<stem>[^@/]+)@(?P<since>[0-9]+)(?P<suffix>(?:\.[^.@/]*)?)")
_REVISION_NAME = re.compile(r"r(?P<revision>[1-9][0-9]*)-[a-f0-9]{16}")
_RFC3339_DATE_TIME = re.compile(
    r"^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})$"
)
_JSON_BLOCK_OPEN = "```json\n"
_JSON_BLOCK_CLOSE = "\n```"


def launcher() -> Path:
    """Path to this checkout's `bin/leaf` launcher."""
    return PLUGIN_ROOT / "bin" / "leaf"


def run_leaf_cli(
    *args: str,
    input_text: str | None = None,
    env: Mapping[str, str] | None = None,
    cwd: Path | None = None,
    check: bool = True,
) -> subprocess.CompletedProcess[str]:
    """Run `bin/leaf` with `args`, raising `click.ClickException` on failure when
    `check` is True."""
    completed = subprocess.run(
        [str(launcher()), *args],
        input=input_text,
        env=dict(env) if env is not None else None,
        cwd=cwd,
        capture_output=True,
        text=True,
        check=False,
    )
    if check and completed.returncode != 0:
        detail = (completed.stderr or completed.stdout).strip()
        raise click.ClickException(
            f"leaf {' '.join(args)} exited {completed.returncode}"
            + (f": {detail}" if detail else "")
        )
    return completed


def leaf_json(
    *args: str,
    input_text: str | None = None,
    env: Mapping[str, str] | None = None,
    cwd: Path | None = None,
) -> dict:
    """Run a JSON-returning `bin/leaf` command and parse its stdout."""
    completed = run_leaf_cli(*args, input_text=input_text, env=env, cwd=cwd, check=True)
    return json.loads(completed.stdout)


def _help_subcommands(help_text: str) -> list[str]:
    """Subcommand names listed under Click's `Commands:` or Effect CLI's `SUBCOMMANDS`."""
    names: list[str] = []
    in_section = False
    for line in help_text.splitlines():
        stripped = line.strip()
        if stripped in ("Commands:", "SUBCOMMANDS"):
            in_section = True
            continue
        if in_section:
            if not stripped:
                continue
            if not line.startswith("  "):
                break
            if match := re.match(r"^  ([a-z][a-z0-9-]*)(?:\s|$)", line):
                names.append(match.group(1))
    return names


@functools.cache
def leaf_cli_commands() -> list[str]:
    """Every public command `bin/leaf --help` declares, as an agent types it."""
    top = _help_subcommands(run_leaf_cli("--help").stdout)

    def expand(name: str) -> list[str]:
        children = _help_subcommands(run_leaf_cli(name, "--help").stdout)
        return [f"{name} {child}" for child in children] if children else [name]

    with ThreadPoolExecutor(max_workers=min(8, max(1, len(top)))) as pool:
        groups = list(pool.map(expand, top))
    return sorted(cmd for group in groups for cmd in group)


@functools.cache
def kernel_registry() -> dict:
    """The kernel registry (`browser/runtime/kernel-registry.json`), read once."""
    return json.loads(KERNEL_REGISTRY.read_text(encoding="utf-8"))


def kernel_protocol() -> int:
    """The page protocol version declared by the kernel registry."""
    return kernel_registry()["$events"]["protocol"]


def kernel_event_kinds() -> dict:
    """The fixed event records declared in `$events.kinds`."""
    return kernel_registry()["$events"]["kinds"]


def kernel_event_ownership() -> dict:
    """Fields derived at admission or discarded at browser ingress."""
    return kernel_registry()["$events"]["ownership"]


@functools.cache
def kinds_declaring(flag: str) -> frozenset[str]:
    """Event kinds whose `$events.kinds` contract sets `flag`."""
    return frozenset(
        kind for kind, contract in kernel_event_kinds().items() if contract.get(flag)
    )


_NAMES = kernel_registry()["$names"]
HTML_NAME: str = _NAMES["html"]
WIDGET_NAME: str = _NAMES["widget"]


def is_element_name(name: str) -> bool:
    """Whether a registry key names a Leaf custom element (`WIDGET_NAME`)."""
    return re.fullmatch(WIDGET_NAME, name) is not None


@functools.cache
def authored_classes() -> frozenset[str]:
    """The `lf-` classes an author may write, read from `browser/registry.json` idioms."""
    registry = json.loads((ASSETS / "registry.json").read_text(encoding="utf-8"))
    return frozenset(
        name
        for key in registry
        if not key.startswith("$") and not is_element_name(key)
        for name in re.findall(r"\.(lf-[\w-]+)", key)
    )


def claude_code_config() -> Path:
    """Claude Code's configuration directory."""
    return Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude")


def claude_code_transcript_path(session: str) -> Path | None:
    """Locate a Claude Code session transcript under `claude_code_config()/projects/`."""
    found = sorted(claude_code_config().glob(f"projects/*/{session}.jsonl"))
    return found[0] if found else None


def codex_home() -> Path:
    """The directory Codex keeps this user's configuration, history, and sockets in."""
    return Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")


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


def session_key(session_id: str) -> str:
    """Stable filesystem-safe prefix for state-home files belonging to `session_id`."""
    return hashlib.sha256(session_id.encode()).hexdigest()[:32]


def record_name(name: str) -> str:
    """Logical filename for a shaped record (`files@50.json` -> `files.json`)."""
    shaped = _SHAPED.fullmatch(name)
    return name if shaped is None else shaped["stem"] + shaped["suffix"]


def _still_named(held: int, path: Path) -> bool:
    try:
        return os.path.samestat(os.fstat(held), os.stat(path))
    except FileNotFoundError:
        return False


@contextlib.contextmanager
def flocked(path: Path):
    """Exclusive POSIX `flock(2)` lock on `path`, verifying inode identity after
    acquisition and unlocking before close."""
    events = path.name == EVENTS_FILE
    flags = os.O_RDWR if events else os.O_RDWR | os.O_CREAT | os.O_APPEND
    while True:
        held = os.open(path, flags, 0o666)
        try:
            fcntl.flock(held, fcntl.LOCK_EX)
            if _still_named(held, path):
                break
            fcntl.flock(held, fcntl.LOCK_UN)
        except BaseException:
            os.close(held)
            raise
        os.close(held)
    try:
        with open(held, "r+b" if events else "a+b", closefd=False) as stream:
            yield stream
    finally:
        fcntl.flock(held, fcntl.LOCK_UN)
        os.close(held)


def _fsync_parents(paths: Iterable[Path]) -> None:
    for parent in {path.parent for path in paths}:
        fd = os.open(parent, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def replace_bytes(writes: list[tuple[Path, bytes, bool]]) -> None:
    """Durably stage bytes before atomically replacing each `(target, data, preserve_mode)`."""
    staged: list[tuple[Path, Path]] = []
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
                    with contextlib.suppress(FileNotFoundError):
                        os.fchmod(stream.fileno(), stat.S_IMODE(target.stat().st_mode))
                os.fsync(stream.fileno())
        for tmp, target in staged:
            os.replace(tmp, target)
        _fsync_parents(target for target, _data, _mode in writes)
    finally:
        for tmp, _ in staged:
            tmp.unlink(missing_ok=True)


def write_json(path: Path, obj: object) -> None:
    """Atomically replace a JSON file, preserving a regular target's mode."""
    data = (json.dumps(obj, ensure_ascii=False) + "\n").encode()
    replace_bytes([(path, data, not path.is_symlink())])


def now_iso() -> str:
    """Current local time in Leaf's RFC 3339 millisecond format."""
    return datetime.now().astimezone().isoformat(timespec="milliseconds")


def aware_instant(value: str) -> datetime | None:
    """Parse an RFC 3339 timestamp with explicit timezone offset, or None."""
    if not _RFC3339_DATE_TIME.fullmatch(value):
        return None
    normalized = value[:-1] + "+00:00" if value[-1] in "Zz" else value
    try:
        parsed = datetime.fromisoformat(normalized)
    except ValueError:
        return None
    return parsed if parsed.utcoffset() is not None else None


def observation_time(value: str) -> datetime:
    """Parse an RFC 3339 timestamp with timezone offset, raising ValueError if invalid."""
    if (instant := aware_instant(value)) is None:
        raise ValueError(f"{value!r} is not an RFC 3339 time with its timezone offset")
    return instant


def initialized(page_dir: Path) -> bool:
    """Whether `page_dir` holds an event log (`events.jsonl`)."""
    return (page_dir / EVENTS_FILE).is_file()


def is_preview(page_dir: Path) -> bool:
    """Whether `page_dir` holds a developer preview marker record."""
    return any(page_dir.glob("preview@*.json"))


def known_pages() -> list[Path]:
    """Existing page directories known to `leaf_state_home()` (`pages/` and `claims/`)."""
    root = leaf_state_home().resolve()
    pages_dir = root / "pages"
    found = (
        {p.resolve() for p in pages_dir.iterdir() if p.is_dir()}
        if pages_dir.is_dir()
        else set()
    )
    claims_dir = root / "claims"
    if claims_dir.is_dir():
        for path in claims_dir.glob("*@*.json"):
            try:
                stored = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if (
                isinstance(stored, dict)
                and str(stored.get("format", "")).startswith("leaf-claim/")
                and isinstance(stored.get("page"), str)
                and (page := Path(stored["page"])).is_dir()
            ):
                found.add(page.resolve())
    return sorted(found)


def _parse_stored_events(data: bytes) -> list[dict]:
    events: list[dict] = []
    lines = data.split(b"\n")
    if lines and lines[-1] == b"":
        lines.pop()
    for i, line in enumerate(lines):
        if not line.strip():
            continue
        try:
            event = json.loads(line.decode("utf-8"))
        except (json.JSONDecodeError, UnicodeDecodeError):
            continue
        event["seq"] = i + 1
        events.append(event)
    return events


def read_stored_events(page_dir: Path) -> list[dict]:
    """Every event in `page_dir/events.jsonl` as stored (keeping private `context`)."""
    path = page_dir / EVENTS_FILE
    try:
        data = path.read_bytes()
    except FileNotFoundError:
        return []
    return _parse_stored_events(data)


def read_events(page_dir: Path) -> list[dict]:
    """Every event in `page_dir/events.jsonl`, with private `context` stripped."""
    events = read_stored_events(page_dir)
    for event in events:
        event.pop("context", None)
    return events


def revision_events(page_dir: Path) -> dict[int, dict]:
    """Each live revision number mapped to the event that activated it, in log order."""
    return {
        event["revision"]: event
        for event in read_events(page_dir)
        if _REVISION_NAME.fullmatch(event.get("activation", ""))
    }


def is_answer(event: dict) -> bool:
    """Whether an event is a non-failure agent reply settling `responds`."""
    return (
        event["kind"] == "reply"
        and event["author"] == "agent"
        and event.get("responds") is not None
        and "failure" not in event
    )


def thread_names(events: list[dict]) -> dict[str, str]:
    """Map every comment and reply id in `events` to its opening thread id."""
    names: dict[str, str] = {}
    for event in events:
        if event["kind"] == "comment":
            names[event["id"]] = event["id"]
        elif event["kind"] == "reply":
            names[event["id"]] = names[event["parent"]]
    return names


def select_pickups(
    events: list[dict],
    *,
    phase: str | None,
    input_id: str | None = None,
) -> list[dict]:
    """Select admitted pickup events matching `phase` and optional `input_id`."""
    return [
        event
        for event in events
        if event["kind"] == "pickup"
        and (phase is None or event["phase"] == phase)
        and (input_id is None or input_id in event["events"])
    ]


def inline_delivery(context: str) -> tuple[dict, str] | None:
    """Extract an inline delivery JSON block and trailing text from hook context."""
    _, opening, rest = context.partition(f"{INLINE_OPENING}\n\n")
    if not opening or not rest.startswith(_JSON_BLOCK_OPEN):
        return None
    try:
        value, end = json.JSONDecoder().raw_decode(rest, len(_JSON_BLOCK_OPEN))
    except ValueError:
        return None
    if not rest.startswith(_JSON_BLOCK_CLOSE, end):
        return None
    return value, rest[end + len(_JSON_BLOCK_CLOSE) :].removeprefix("\n")


@functools.cache
def _type_pattern(types: tuple[str, ...]) -> re.Pattern[bytes]:
    alts = b"|".join(re.escape(name.encode("utf-8")) for name in types)
    return re.compile(rb'"type"\s*:\s*"(?:' + alts + rb')"')


def _archive_names(archive_dir: Path) -> list[str]:
    try:
        return sorted(
            entry.name
            for entry in archive_dir.iterdir()
            if entry.name.endswith((".jsonl.gz", ".jsonl"))
        )
    except FileNotFoundError:
        return []


def _trace_lines(page_dir: Path, pattern: re.Pattern[bytes] | None) -> list[bytes]:
    archive_dir = page_dir / OBSERVATIONS_ARCHIVE_DIR
    live_path = page_dir / OBSERVATIONS_FILE
    while True:
        before = _archive_names(archive_dir)
        gz_names = {name for name in before if name.endswith(".jsonl.gz")}
        selected = [
            name for name in before if name in gz_names or f"{name}.gz" not in gz_names
        ]
        raw_lines: list[bytes] = []
        changed = False
        for name in selected:
            try:
                data = (archive_dir / name).read_bytes()
                if name.endswith(".jsonl.gz"):
                    data = gzip.decompress(data)
            except (FileNotFoundError, EOFError, OSError):
                if _archive_names(archive_dir) != before:
                    changed = True
                    break
                continue
            raw_lines.extend(
                line
                for line in data.split(b"\n")
                if line and (pattern is None or pattern.search(line))
            )
        if changed:
            continue
        try:
            live_data = live_path.read_bytes()
        except FileNotFoundError:
            live_data = b""
        if _archive_names(archive_dir) != before:
            continue
        raw_lines.extend(
            line
            for line in live_data.split(b"\n")
            if line and (pattern is None or pattern.search(line))
        )
        return raw_lines


def read_observations(
    page_dir: Path,
    *,
    tab: str | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
    types: tuple[str, ...] = (),
) -> list[dict]:
    """Read host-ordered diagnostics from `events.jsonl`, rotated archives under
    `observations/`, and live `observations.jsonl`, deduplicating retried client rows."""
    want = set(types)
    lines: list[dict] = (
        [
            {
                "source": "semantic",
                "type": "event",
                "context": event.pop("context", None),
                "ts": event["ts"],
                "event": event,
            }
            for event in read_stored_events(page_dir)
        ]
        if not want or "event" in want
        else []
    )
    obs_types = tuple(sorted(want - {"event"}))
    if not want or obs_types:
        pattern = _type_pattern(obs_types) if obs_types else None
        for line in _trace_lines(page_dir, pattern):
            try:
                lines.append(json.loads(line))
            except (json.JSONDecodeError, UnicodeDecodeError):
                continue
    records = []
    seen = set()
    for row in lines:
        if want and row.get("type") not in want:
            continue
        stamp = observation_time(row["ts"])
        if until is not None and stamp >= until:
            continue
        if row["source"] == "client":
            key = (row["tab"], row["sequence"])
            if key in seen:
                continue
            seen.add(key)
        records.append((stamp, row))
    dated = sorted(
        (stamp, row.get("sequence", 0), index, row)
        for index, (stamp, row) in enumerate(records)
    )
    return [
        row
        for stamp, _, _, row in dated
        if (tab is None or row.get("tab") == tab) and (since is None or stamp >= since)
    ]


def distinct_observations(rows: Iterable[dict]) -> Iterator[dict]:
    """Collapse copies of the same observation across pages by `observation` id."""
    seen: set[object] = set()
    for row in rows:
        if (identity := row.get("observation")) is not None:
            if identity in seen:
                continue
            seen.add(identity)
        yield row


def _jsonl_line(record: dict) -> str:
    line = json.dumps(record, ensure_ascii=False)
    for ch in "\u2028\u2029\u0085":
        line = line.replace(ch, f"\\u{ord(ch):04x}")
    return line


def append_observations(page_dir: Path, records: list[dict]) -> list[dict]:
    """Append diagnostic JSONL rows to `page_dir/observations.jsonl` under an
    exclusive lock, checking inode identity in case the writer rotated the file."""
    stamp = now_iso()
    stamped = [{"ts": stamp, **record} for record in records]
    data = "".join(_jsonl_line(record) + "\n" for record in stamped).encode()
    path = page_dir / OBSERVATIONS_FILE
    while True:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
        with os.fdopen(fd, "wb") as stream:
            fcntl.flock(stream.fileno(), fcntl.LOCK_EX)
            if not _still_named(stream.fileno(), path):
                continue
            stream.write(data)
            stream.flush()
            break
    return stamped


def layer_packages(page_dir: Path) -> list[str] | None:
    """The packages selected by `page_dir/layer.json` at any protocol, or None."""
    path = page_dir / LAYER_FILE
    try:
        stored = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    if not isinstance(stored, dict):
        return None
    kind, _, protocol = str(stored.get("format", "")).rpartition("/")
    if kind != "leaf-layer" or not protocol.isdecimal():
        return None
    return list(stored["packages"])


def local_package_roots(page_dir: Path) -> list[Path]:
    """Resolved roots of local path-selected packages inside `page_dir`.

    Returns `[]` when `layer.json` is absent or names a missing/unreadable local
    package, matching `leaf.source.package_lint.local_packages`.
    """
    packages = layer_packages(page_dir)
    if packages is None:
        return []
    page_root = page_dir.resolve()
    roots: list[Path] = []
    for spec in packages:
        if re.fullmatch(HTML_NAME, spec) is not None:
            continue
        candidate = (page_dir / spec).resolve()
        if not candidate.is_dir():
            return []
        registry = candidate / "registry.json"
        if registry.is_file():
            try:
                parsed = json.loads(registry.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                return []
            if not isinstance(parsed, dict):
                return []
        if candidate.is_relative_to(page_root):
            roots.append(candidate)
    return roots


def package_declarations(package_root: Path) -> dict:
    """Element declarations in `package_root/registry.json`, or `{}` if absent."""
    registry = package_root / "registry.json"
    if not registry.is_file():
        return {}
    return json.loads(registry.read_text(encoding="utf-8"))


def module_paths(
    declarations: Mapping[str, object],
    package_root: Path,
    *directories: str,
) -> dict[str, str]:
    """Each declared element tag mapped to its `<dir>/<tag>.js` relative path."""
    found: dict[str, str] = {}
    for tag in declarations:
        if not is_element_name(tag):
            continue
        for directory in directories:
            rel = f"{directory}/{tag}.js"
            if (package_root / rel).is_file():
                found[tag] = rel
                break
    return found


def lint_page_packages(page_dir: Path) -> list[dict]:
    """Run Leaf's canonical package linter (`bin/leaf page _lint-packages`) and return
    its finding dicts."""
    if (
        not local_package_roots(page_dir)
        and not (page_dir / "page" / "widgets").is_dir()
    ):
        return []
    return list(leaf_json("page", "_lint-packages", str(page_dir)).get("findings", []))


def media_name(data: bytes, suffix: str) -> str:
    """Content-addressed filename for media bytes (`SHA-256[:16] + lowercase suffix`)."""
    return hashlib.sha256(data).hexdigest()[:MEDIA_DIGEST] + suffix.lower()


def write_media(directory: Path, data: bytes, suffix: str) -> str:
    """Write `data` into `directory` under `media_name`, refusing digest collisions."""
    name = media_name(data, suffix)
    target = directory / name
    directory.mkdir(exist_ok=True)
    if target.exists() or target.is_symlink():
        if target.is_symlink() or not target.is_file() or target.read_bytes() != data:
            raise RuntimeError(f"media digest collision at {target}")
    else:
        replace_bytes([(target, data, False)])
    return name


def require_media_type(path: Path) -> None:
    """Refuse `path` unless its suffix is in `MEDIA_TYPES`."""
    if path.suffix.lower() not in MEDIA_TYPES:
        raise click.ClickException(
            f"{path}: not a media type leaf serves — {', '.join(sorted(MEDIA_TYPES))}"
        )
