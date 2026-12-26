"""Shared paths, JSON-derived facts, locking, and on-disk page readers for `leaf_dev`.

Provides canonical repository/state paths, kernel/registry facts read from the
committed JSON registries, POSIX locking and atomic writes, and direct JSON/JSONL
readers for page logs, observations, layers, local packages, and content-addressed
media so decoupled `leaf_dev` modules do not import `src/leaf/` internals.
"""

from __future__ import annotations

import contextlib
import fcntl
import functools
import gzip
import hashlib
import hmac
import json
import os
import re
import stat
import subprocess
import tempfile
from collections.abc import Iterable, Mapping
from datetime import datetime
from pathlib import Path
from typing import Any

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
DATA_DIR = "data"
MEDIA_DIR = "media"
MEDIA_DIGEST = 16
WAITER_LOCK = "waiter.lock"
SERVER_LOCK = "server.lock"
DATA_SOURCE_SINCE = 16
READER_SINCE = 1
ACCESS_SINCE = 13
SERVICE_SINCE = 15
CLAIM_SINCE = 68
SESSION_SINCE = 70
COMPLETION_SINCE = 43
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
_JSON_BLOCK_OPEN = "```json\n"
_JSON_BLOCK_CLOSE = "\n```"


def launcher() -> Path:
    """Path to this checkout's `bin/leaf` launcher."""
    return PLUGIN_ROOT / "bin" / "leaf"


@functools.cache
def kernel_registry() -> dict:
    """The kernel registry (`browser/runtime/kernel-registry.json`), read once."""
    return json.loads(KERNEL_REGISTRY.read_text(encoding="utf-8"))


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
    """Hold an exclusive POSIX `flock(2)` lock on `path` while the block runs."""
    with open(path, "a+b") as lock:
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(lock.fileno(), fcntl.LOCK_UN)


def replace_bytes(writes: Iterable[tuple[Path, bytes]]) -> None:
    """Stage bytes beside each target and replace them atomically."""
    staged: list[tuple[Path, Path]] = []
    try:
        for target, data in writes:
            fd, name = tempfile.mkstemp(
                prefix=".leaf-", suffix=".tmp", dir=target.parent
            )
            tmp = Path(name)
            staged.append((tmp, target))
            with os.fdopen(fd, "wb") as stream:
                stream.write(data)
        for tmp, target in staged:
            os.replace(tmp, target)
    finally:
        for tmp, _ in staged:
            tmp.unlink(missing_ok=True)


def now_iso() -> str:
    """Current local time in Leaf's RFC 3339 millisecond format."""
    return datetime.now().astimezone().isoformat(timespec="milliseconds")


def observation_time(value: str) -> datetime:
    """Parse an ISO 8601 / RFC 3339 timestamp with explicit timezone offset."""
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        parsed = None
    if parsed is None or parsed.utcoffset() is None:
        raise ValueError(f"{value!r} is not an RFC 3339 time with its timezone offset")
    return parsed


def initialized(page_dir: Path) -> bool:
    """Whether `page_dir` holds an event log (`events.jsonl`)."""
    return (page_dir / EVENTS_FILE).is_file()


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
    return [row for stamp, _, _, row in dated if since is None or stamp >= since]


def append_observations(page_dir: Path, records: list[dict]) -> list[dict]:
    """Append diagnostic JSONL rows to `page_dir/observations.jsonl` under an
    exclusive lock, checking inode identity in case the writer rotated the file."""
    stamp = now_iso()
    stamped = [{"ts": stamp, **record} for record in records]
    data = "".join(json.dumps(record) + "\n" for record in stamped).encode()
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
    """Paths of local path-selected packages inside `page_dir`.

    Returns `[]` when `layer.json` is absent or names a missing local package.
    """
    packages = layer_packages(page_dir)
    if packages is None:
        return []
    base = Path(os.path.normpath(page_dir))
    roots: list[Path] = []
    for spec in packages:
        if re.fullmatch(HTML_NAME, spec) is not None:
            continue
        candidate = Path(os.path.normpath(base / spec))
        if not candidate.is_dir():
            return []
        if candidate.is_relative_to(base):
            roots.append(candidate)
    return roots


def package_declarations(package_root: Path) -> dict:
    """Element declarations in `package_root/registry.json`, or `{}` if absent."""
    registry = package_root / "registry.json"
    if not registry.is_file():
        return {}
    try:
        parsed = json.loads(registry.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return parsed if isinstance(parsed, dict) else {}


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


def media_name(data: bytes, suffix: str) -> str:
    """Content-addressed filename for media bytes (`SHA-256[:16] + lowercase suffix`)."""
    return hashlib.sha256(data).hexdigest()[:MEDIA_DIGEST] + suffix.lower()


def write_media(directory: Path, data: bytes, suffix: str) -> str:
    """Write `data` into `directory` under `media_name` if not already present."""
    name = media_name(data, suffix)
    target = directory / name
    directory.mkdir(exist_ok=True)
    if not target.exists():
        target.write_bytes(data)
    return name


def require_media_type(path: Path) -> None:
    """Refuse `path` unless its suffix is in `MEDIA_TYPES`."""
    if path.suffix.lower() not in MEDIA_TYPES:
        raise click.ClickException(
            f"{path}: not a media type leaf serves — {', '.join(sorted(MEDIA_TYPES))}"
        )


def kernel_protocol() -> int:
    """The current `$events.protocol` integer from `kernel-registry.json`."""
    return int(kernel_registry()["$events"]["protocol"])


def page_key(page_dir: Path) -> str:
    """Stable filesystem-safe prefix for state-home files naming `page_dir`."""
    return hashlib.sha256(str(page_dir.resolve()).encode()).hexdigest()


def data_publication_path(page_dir: Path, source: str) -> Path:
    """On-disk shaped path of `source`'s published data record."""
    return page_dir / DATA_DIR / f"{source}@{DATA_SOURCE_SINCE}.json"


def _read_shaped_json(path: Path, kind: str, since: int) -> dict | None:
    try:
        parsed = json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, OSError, ValueError):
        return None
    if not isinstance(parsed, dict) or parsed.get("format") != f"leaf-{kind}/{since}":
        return None
    return parsed


def read_reader(page_dir: Path) -> dict | None:
    """The last human browser that showed `page_dir`, or None if none has."""
    return _read_shaped_json(
        page_dir / f"reader@{READER_SINCE}.json", "reader", READER_SINCE
    )


def session_record(session_id: str, *, state_home: Path | None = None) -> dict | None:
    """Read `session_id`'s `@70` lifecycle record from `state_home`, or None,
    with its `turn` object flattened to `turn` (id or None) and `turn_closed`."""
    home = state_home or leaf_state_home()
    record = _read_shaped_json(
        home / "sessions" / f"{session_key(session_id)}@{SESSION_SINCE}.lifecycle",
        "session",
        SESSION_SINCE,
    )
    if record is None:
        return None
    turn = record.get("turn")
    turn_id = (
        turn.get("id")
        if isinstance(turn, dict) and turn.get("kind") in ("open", "closed")
        else None
    )
    turn_closed_at = (
        turn.get("closedAt")
        if isinstance(turn, dict) and turn.get("kind") == "closed"
        else None
    )
    return {
        **record,
        "ended": record.get("endedAt"),
        "turn": turn_id,
        "turn_closed": turn_closed_at,
    }


def turn_open(record: Mapping[str, object] | None, turn_id: str | None = None) -> bool:
    """Whether `record` holds an open turn (and matches `turn_id` when given)."""
    if not record or record.get("ended") is not None:
        return False
    current = record.get("turn")
    return (
        isinstance(current, str)
        and record.get("turn_closed") is None
        and turn_id in (None, current)
    )


def turn_closed(
    record: Mapping[str, object] | None, turn_id: str | None = None
) -> bool:
    """Whether `record` holds a closed turn (and matches `turn_id` when given)."""
    if not record:
        return False
    return record.get("turn_closed") is not None and turn_id in (
        None,
        record.get("turn"),
    )


def page_claim(page_dir: Path, *, state_home: Path | None = None) -> dict | None:
    """Read `page_dir`'s claim (`@68`) joined with its claimant's session (`@70`),
    exposing flattened `turn` and `turn_closed` fields."""
    home = state_home or leaf_state_home()
    claim = _read_shaped_json(
        home / "claims" / f"{page_key(page_dir)}@{CLAIM_SINCE}.json",
        "claim",
        CLAIM_SINCE,
    )
    if claim is None:
        return None
    session = session_record(claim["id"], state_home=home)
    return {
        **claim,
        "turn": session["turn"] if session is not None else None,
        "turn_closed": session["turn_closed"] if session is not None else None,
        "ended": session["ended"] if session is not None else None,
    }


@contextlib.contextmanager
def take_session_lane(session_id: str, *, state_home: Path | None = None):
    """Take `session_id`'s `fork-lane` lease, superseding any earlier holder."""
    home = state_home or leaf_state_home()
    sessions_dir = home / "sessions"
    sessions_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = sessions_dir / f"{session_key(session_id)}.fork-lane"
    fd, staged_name = tempfile.mkstemp(dir=sessions_dir, prefix=f"{path.name}.")
    staged = Path(staged_name)
    lease = os.fdopen(fd, "w+b")
    try:
        fcntl.flock(lease.fileno(), fcntl.LOCK_EX)
        lease.write(str(kernel_protocol()).encode("utf-8"))
        lease.flush()
        os.replace(staged, path)
    except BaseException:
        lease.close()
        staged.unlink(missing_ok=True)
        raise
    try:
        yield path
    finally:
        fcntl.flock(lease.fileno(), fcntl.LOCK_UN)
        lease.close()


def _lock_is_held(path: Path) -> bool:
    try:
        fd = os.open(path, os.O_RDONLY)
    except FileNotFoundError:
        return False
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return True
    else:
        fcntl.flock(fd, fcntl.LOCK_UN)
        return False
    finally:
        os.close(fd)


def running_server(page_dir: Path, *, state_home: Path | None = None) -> dict | None:
    """Return `page_dir`'s active service record while its incarnation holds `server.lock`."""
    lock_path = page_dir / SERVER_LOCK
    if not _lock_is_held(lock_path):
        return None
    service = _read_shaped_json(
        page_dir / f"service@{SERVICE_SINCE}.json", "service", SERVICE_SINCE
    )
    if not service or not service.get("enabled") or not service.get("server_id"):
        return None
    try:
        held = lock_path.read_bytes()
    except FileNotFoundError:
        return None
    if held != str(service["server_id"]).encode("utf-8"):
        return None
    home = state_home or leaf_state_home()
    access = _read_shaped_json(
        home / f"access@{ACCESS_SINCE}.json", "access", ACCESS_SINCE
    )
    token = access.get("token") if access else None
    if isinstance(token, str) and token:
        host = str(service["host"])
        origin_host = f"[{host}]" if ":" in host else host
        tag = hmac.new(
            token.encode("utf-8"), page_key(page_dir).encode("utf-8"), "sha256"
        ).hexdigest()[:16]
        return {
            **service,
            "url": f"http://{origin_host}:{service['port']}/{tag}/?t={token}",
        }
    return service


def successful_replies(events: list[dict], responds: str) -> list[dict]:
    """Agent answers to `responds` in log order, with `edit` rewrites folded into
    `text` and quiet `no_reply` settlements kept."""
    withdrawn = {event["undoes"] for event in events if event["kind"] == "undo"}
    folded: dict[str, dict] = {}
    replies: list[dict] = []
    for event in events:
        if event["id"] in withdrawn:
            continue
        if is_answer(event) and event.get("responds") == responds:
            copy = dict(event)
            folded[copy["id"]] = copy
            replies.append(copy)
        elif event["kind"] == "edit" and event["message"] in folded:
            folded[event["message"]]["text"] = event["text"]
    return replies


def opened_input_ids(events: list[dict], **into: str | None) -> set[str]:
    """The events recorded as entering a harness's context (`phase="opened"`)."""
    return {
        input_id
        for pickup in select_pickups(events, phase="opened")
        if into.items() <= pickup.items()
        for input_id in pickup["events"]
    }


def requires_agent_attention(event: dict) -> bool:
    """Whether admission marked `event` as owing the agent attention."""
    return event.get("attention") is True


_MIN_BUN_VERSION = (1, 4, 5)


def _bun_version(candidate: Path) -> tuple[int, ...] | None:
    try:
        result = subprocess.run(
            [str(candidate), "--version"],
            capture_output=True,
            text=True,
            env={**os.environ, "BUN_OPTIONS": ""},
            check=False,
            timeout=5,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if result.returncode != 0:
        return None
    match = re.match(r"(\d+)\.(\d+)\.(\d+)", result.stdout.strip())
    return tuple(int(part) for part in match.groups()) if match else None


@functools.cache
def _resolve_bun(path_env: str, home_bin: str) -> str:
    seen: set[Path] = set()
    too_old: str | None = None
    for directory in (*(p for p in path_env.split(os.pathsep) if p), home_bin):
        candidate = Path(directory) / "bun"
        if candidate in seen or not (
            candidate.is_file() and os.access(candidate, os.X_OK)
        ):
            continue
        seen.add(candidate)
        version = _bun_version(candidate)
        if version is not None and version >= _MIN_BUN_VERSION:
            return str(candidate)
        if version is not None and too_old is None:
            too_old = ".".join(str(part) for part in version)
    if too_old is not None:
        raise RuntimeError(f"Leaf needs bun >= 1.4.5, found {too_old}")
    raise RuntimeError("bun >= 1.4.5 not found on PATH or at ~/.bun/bin/bun")


def bun_executable() -> str:
    """Resolve the first `bun >= 1.4.5` on `PATH` or `~/.bun/bin`, matching `bin/leaf`."""
    return _resolve_bun(os.environ.get("PATH", ""), str(Path.home() / ".bun" / "bin"))


def bun_command(arm: Path = PLUGIN_ROOT) -> list[str]:
    """Bun command prefix using `arm`'s vendored `server/vendor/tsconfig.json`."""
    return [
        bun_executable(),
        "--no-install",
        "--no-env-file",
        "--config=/dev/null",
        f"--tsconfig-override={arm / 'server' / 'vendor' / 'tsconfig.json'}",
    ]


def run_server_bridge(
    arm: Path,
    action: str,
    *args: str,
    input_data: object | None = None,
    env: Mapping[str, str] | None = None,
) -> Any:
    """Invoke `dev/ts/server-bridge.ts` against `arm`'s Bun `server/` modules."""
    command = [
        *bun_command(arm),
        str(PLUGIN_ROOT / "dev" / "ts" / "server-bridge.ts"),
        action,
        str(arm),
        *args,
    ]
    result = subprocess.run(
        command,
        input=json.dumps(input_data) if input_data is not None else None,
        capture_output=True,
        text=True,
        env=dict(env) if env is not None else None,
        check=False,
    )
    if result.returncode != 0:
        detail = (result.stderr or result.stdout).strip()
        raise RuntimeError(f"server-bridge {action} failed: {detail}")
    return json.loads(result.stdout)
