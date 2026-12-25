"""On-disk storage readers and `bin/leaf` CLI helpers for Python tests.

Decouples surviving Python browser, journey, and harness code from internal
`src/leaf/` modules by speaking only Leaf's on-disk contracts (`events.jsonl`,
JSON records, `flock(2)` leases) and the public `bin/leaf` launcher.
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
import subprocess
import tempfile
from collections.abc import Sequence
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "browser"
BUNDLED_PACKAGES = ROOT / "packages"
DEFAULT_PACKAGE = BUNDLED_PACKAGES / "default"
KERNEL_REGISTRY = ASSETS / "runtime" / "kernel-registry.json"

EVENTS_FILE = "events.jsonl"
LAYER_FILE = "layer.json"
PREVIEW_FILE = "preview.json"
SERVICE_FILE = "service.json"
DRAFTS_FILE = "drafts.json"
READER_FILE = "reader.json"
OBSERVATIONS_FILE = "observations.jsonl"
NO_KEY = "open the link your agent gave you; it carries the key"
_REVISION_NAME = r"r(?P<revision>[1-9][0-9]*)-[a-f0-9]{16}"

# Preserve the host's bun install directory across tests that monkeypatch HOME.
_TOOL_DIRS = tuple(
    str(path) for path in (Path.home() / ".bun" / "bin",) if path.is_dir()
)


def _cli_env(env: dict[str, str] | None = None) -> dict[str, str]:
    merged = dict(os.environ if env is None else env)
    current = merged.get("PATH", "")
    parts = current.split(os.pathsep) if current else []
    extras = [directory for directory in _TOOL_DIRS if directory not in parts]
    if extras:
        merged["PATH"] = os.pathsep.join([*parts, *extras])
    return merged


def run_leaf(
    *args: object,
    check: bool = True,
    input: str | None = None,
    env: dict[str, str] | None = None,
) -> subprocess.CompletedProcess[str]:
    """Run Leaf through `bin/leaf`."""
    completed = subprocess.run(
        [str(ROOT / "bin" / "leaf"), *(str(arg) for arg in args)],
        capture_output=True,
        text=True,
        input=input,
        env=_cli_env(env),
        check=False,
    )
    if check:
        assert completed.returncode == 0, completed.stdout + completed.stderr
    return completed


def state_home() -> Path:
    """`$XDG_STATE_HOME/leaf` (default `~/.local/state/leaf`), owner-only (0700)."""
    root = os.environ.get("XDG_STATE_HOME") or Path.home() / ".local" / "state"
    home = Path(root) / "leaf"
    try:
        if stat.S_IMODE(home.stat().st_mode) != 0o700:
            home.chmod(0o700)
    except FileNotFoundError:
        home.mkdir(mode=0o700, parents=True, exist_ok=True)
    return home


def page_key(page_dir: Path) -> str:
    """Filesystem-safe identity for state held outside one page directory."""
    return hashlib.sha256(str(page_dir.resolve()).encode()).hexdigest()


def _session_key(session_id: str) -> str:
    """Leading filename prefix of every state-home file belonging to `session_id`."""
    return hashlib.sha256(session_id.encode()).hexdigest()[:32]


def session_file(session_id: str, suffix: str) -> Path:
    """One state-home file belonging to `session_id` under `sessions/`."""
    sessions = state_home() / "sessions"
    sessions.mkdir(exist_ok=True)
    return sessions / f"{_session_key(session_id)}.{suffix}"


def now_iso() -> str:
    """Current instant in Leaf's RFC 3339 format."""
    return datetime.now().astimezone().isoformat(timespec="milliseconds")


def parse_events(data: bytes) -> list[dict]:
    """Parse `events.jsonl` bytes as application readings take them (1-based `seq`,
    private session `context` stripped, torn/blank lines skipped)."""
    events: list[dict] = []
    lines = data.split(b"\n")
    if lines and lines[-1] == b"":
        lines.pop()
    for index, line in enumerate(lines):
        if not line.strip():
            continue
        try:
            event = json.loads(line.decode("utf-8"))
        except (json.JSONDecodeError, UnicodeDecodeError):
            continue
        event.pop("context", None)
        event["seq"] = index + 1
        events.append(event)
    return events


def read_events(page_dir: Path) -> list[dict]:
    """Read every event from `page_dir / events.jsonl`, or `[]` where none exists."""
    path = Path(page_dir) / EVENTS_FILE
    try:
        data = path.read_bytes()
    except FileNotFoundError:
        return []
    return parse_events(data)


def _revision_events(page_dir: Path) -> dict[int, dict]:
    """Each live revision number mapped to the event that activated it, in log order."""
    return {
        event["revision"]: event
        for event in read_events(page_dir)
        if re.fullmatch(_REVISION_NAME, event.get("activation", ""))
    }


def list_revisions(page_dir: Path) -> list[int]:
    """Live revision numbers of `page_dir` in activation order."""
    return list(_revision_events(page_dir))


def latest_revision(page_dir: Path) -> int | None:
    """Newest live revision number of `page_dir`, or `None` before activation."""
    return max(_revision_events(page_dir), default=None)


def revision_name(page_dir: Path, revision: int) -> str:
    """Artifact filename stem (without `.html`) of `revision` in `page_dir`."""
    event = _revision_events(page_dir).get(revision)
    if event is None:
        raise KeyError(f"no revision r{revision} in {page_dir}")
    return event["activation"]


def version_revisions(events: list[dict]) -> dict[int, int]:
    """Stamped version number to the exact revision each `version` event stamped."""
    return {
        event["version"]: event["revision"]
        for event in events
        if event["kind"] == "version"
    }


def read_json(path: Path):
    """Read a JSON file, returning `None` when it does not exist."""
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None


def write_json(path: Path, obj: object) -> None:
    """Atomically replace a JSON file, preserving a regular target's mode."""
    data = (json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8")
    preserve_mode = not path.is_symlink()
    fd, name = tempfile.mkstemp(prefix=".leaf-", suffix=".tmp", dir=path.parent)
    tmp = Path(name)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            if preserve_mode:
                with contextlib.suppress(FileNotFoundError):
                    os.fchmod(stream.fileno(), stat.S_IMODE(path.stat().st_mode))
            os.fsync(stream.fileno())
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def _still_named(held: int, path: Path) -> bool:
    try:
        return os.path.samestat(os.fstat(held), os.stat(path))
    except FileNotFoundError:
        return False


@contextlib.contextmanager
def flocked(path: Path):
    """Acquire an exclusive `flock(2)` lease on `path` while the block runs."""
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


def lock_is_held(path: Path) -> bool:
    """Whether another process currently holds an exclusive `flock(2)` lease on `path`."""
    while True:
        try:
            with open(path, "rb") as probe:
                try:
                    fcntl.flock(probe, fcntl.LOCK_SH | fcntl.LOCK_NB)
                except OSError:
                    held = True
                else:
                    held = False
                    fcntl.flock(probe, fcntl.LOCK_UN)
                if _still_named(probe.fileno(), path):
                    return held
        except OSError:
            return False


@functools.cache
def kernel_registry() -> dict:
    """The kernel registry (`browser/runtime/kernel-registry.json`), read once."""
    return json.loads(KERNEL_REGISTRY.read_text(encoding="utf-8"))


def kernel_protocol() -> int:
    """The current page protocol from `browser/runtime/kernel-registry.json`."""
    return kernel_registry()["$events"]["protocol"]


def _layer_protocol(stored: dict) -> int | None:
    kind, _, protocol = str(stored.get("format", "")).rpartition("/")
    return int(protocol) if kind == "leaf-layer" and protocol.isdecimal() else None


def layer_packages(page_dir: Path) -> list[str] | None:
    """The package selection recorded in `page_dir / layer.json`, or `None`."""
    stored = read_json(Path(page_dir) / LAYER_FILE)
    if not isinstance(stored, dict) or _layer_protocol(stored) is None:
        return None
    return list(stored["packages"])


def layer_record(page_dir: Path) -> dict | None:
    """`page_dir / layer.json` at the current page protocol, less `format`, or `None`."""
    stored = read_json(Path(page_dir) / LAYER_FILE)
    if not isinstance(stored, dict) or _layer_protocol(stored) != kernel_protocol():
        return None
    return {key: value for key, value in stored.items() if key != "format"}


def authored_files(source: Path, companions: Path) -> dict[str, bytes]:
    """Read `index.html` and `page/**` bytes keyed relative to the page directory."""
    try:
        document = {"index.html": source.read_bytes()}
    except FileNotFoundError:
        document = {}
    return {
        **document,
        **{
            "page/" + path.relative_to(companions).as_posix(): path.read_bytes()
            for path in sorted(companions.rglob("*"))
            if path.is_file()
        },
    }


def authored_digest(files: dict[str, bytes]) -> str:
    """Identify the exact HTML and companion paths and bytes a writer read."""
    manifest = {
        name: hashlib.sha256(data).hexdigest() for name, data in sorted(files.items())
    }
    return hashlib.sha256(json.dumps(manifest, sort_keys=True).encode()).hexdigest()


def title_event(thread: str, title: str, identity: dict | None = None) -> dict:
    """The `thread_title` event naming `thread`."""
    return {
        "kind": "thread_title",
        "author": "agent",
        **(identity or {}),
        "thread": thread,
        "title": title,
    }


def set_data(page_dir: Path, source: str, value: object) -> dict:
    """Store one data source's complete value through `bin/leaf data set`."""
    payload = json.dumps(value, ensure_ascii=False, allow_nan=False)
    completed = run_leaf("data", "set", page_dir, source, "--file", "-", input=payload)
    return json.loads(completed.stdout)


def clear_data(page_dir: Path, source: str) -> dict:
    """Remove one data source's publication through `bin/leaf data clear`."""
    completed = run_leaf("data", "clear", page_dir, source)
    return json.loads(completed.stdout)


def resolve_thread(page_dir: Path, message: str) -> dict:
    """Resolve `message`'s thread as the agent through `bin/leaf thread resolve`."""
    completed = run_leaf("thread", "resolve", page_dir, message)
    return json.loads(completed.stdout)


def activate_source(page_dir: Path) -> SimpleNamespace:
    """Activate valid saved source through `bin/leaf page state` and return
    `revision`, `error`, and `created`."""
    before = latest_revision(page_dir)
    state = json.loads(run_leaf("page", "state", page_dir).stdout)
    active = state.get("active")
    revision = active["revision"] if active else None
    error = (state.get("source") or {}).get("error")
    return SimpleNamespace(
        revision=revision,
        error=error,
        created=revision is not None and revision != before,
    )


def init_page(page_dir: Path, selected: Sequence[str] | None = None) -> dict:
    """Initialize or re-vendor a page through `bin/leaf page init`."""
    args: list[object] = ["page", "init"]
    if selected is not None:
        if len(selected) == 0:
            args.append("--no-packages")
        else:
            for package in selected:
                args += ["--package", package]
    args.append(page_dir)
    completed = run_leaf(*args)
    return json.loads(completed.stdout)


def stop_page(page_dir: Path) -> bool:
    """Stop `page_dir`'s server through `bin/leaf server stop`."""
    completed = run_leaf("server", "stop", page_dir)
    return bool(json.loads(completed.stdout)["stopped"])


def export_page(page_dir: Path, output: Path) -> dict:
    """Export a page to one standalone `--runtime` HTML file through `bin/leaf`."""
    completed = run_leaf("page", "export", page_dir, "-o", output, "--runtime")
    return json.loads(completed.stdout)


def read_observations(
    page_dir: Path,
    *,
    types: tuple[str, ...] = (),
) -> list[dict]:
    """Read page observations through `bin/leaf page observations` (Bun)."""
    args: list[object] = ["page", "observations"]
    for kind in types:
        args += ["--type", kind]
    args.append(page_dir)
    completed = run_leaf(*args)
    return [json.loads(line) for line in completed.stdout.splitlines() if line.strip()]


def session_lifecycle(session_id: str) -> dict | None:
    """Read `session_id`'s newest `@<since>.lifecycle` record on disk, or `None`."""
    sessions = state_home() / "sessions"
    if not sessions.is_dir():
        return None
    prefix = f"{_session_key(session_id)}@"
    newest: tuple[int, Path] | None = None
    for path in sessions.glob(f"{prefix}*.lifecycle"):
        since_text = path.stem.removeprefix(prefix)
        if since_text.isdecimal():
            since = int(since_text)
            if newest is None or since > newest[0]:
                newest = (since, path)
    return read_json(newest[1]) if newest is not None else None


def session_turn_closed(record: dict) -> str | None:
    """Closed-turn timestamp of a lifecycle record across `@69` and `@70`."""
    turn = record.get("turn")
    if isinstance(turn, dict):
        return turn.get("closedAt") if turn.get("kind") == "closed" else None
    return record.get("turn_closed")


def claim_page(page_dir: Path, *, alongside: bool = False) -> dict:
    """Claim `page_dir` (and hand over saved source) through `bin/leaf page claim`."""
    args: list[object] = ["page", "claim"]
    if alongside:
        args.append("--alongside")
    args.append(page_dir)
    completed = run_leaf(*args)
    return json.loads(completed.stdout)


def start_server(page_dir: Path, *, alongside: bool = False) -> dict:
    """Start `page_dir`'s server through `bin/leaf server start`."""
    args: list[object] = ["server", "start"]
    if alongside:
        args.append("--alongside")
    args.append(page_dir)
    completed = run_leaf(*args)
    return json.loads(completed.stdout)


def page_state(page_dir: Path) -> dict:
    """Read `page_dir`'s agent-facing state through `bin/leaf page state`."""
    completed = run_leaf("page", "state", page_dir)
    return json.loads(completed.stdout)


def stamp_page(page_dir: Path, text: str = "stamped") -> dict:
    """Stamp `page_dir`'s saved source through `bin/leaf page stamp`."""
    completed = run_leaf("page", "stamp", page_dir, "--text", text)
    return json.loads(completed.stdout)


def record_hook_seen(session_id: str) -> None:
    """Mark Claude Code `session_id` as having run Leaf's hooks through `bin/leaf hook`."""
    env = dict(os.environ)
    if "CLAUDE_PID" in env:
        env["LEAF_DELIVERS"] = env["CLAUDE_PID"]
    run_leaf(
        "hook",
        "--harness",
        "claude-code",
        "--if-claimed",
        input=json.dumps(
            {
                "hook_event_name": "SessionStart",
                "session_id": session_id,
                "source": "startup",
            }
        ),
        env=env,
    )


def publish_listing(page_dir: Path) -> dict:
    """Write `page-listings/<page-key>.json` from `bin/leaf page state` and the held
    `server.lock` incarnation so `cmdPages` lists the page without starting a server."""
    state = page_state(page_dir)
    server = state.get("server")
    server_id = (
        server["server_id"]
        if isinstance(server, dict) and server.get("server_id")
        else (page_dir / "server.lock").read_text(encoding="utf-8")
    )
    resolved_url = (
        server["url"]
        if isinstance(server, dict) and server.get("url")
        else "http://127.0.0.1:1/?t=fixture"
    )
    activity = {
        key: value
        for key, value in state["activity"].items()
        if key not in {"detail_source", "answers"}
    }
    listing = {
        "page": state["page"],
        "server_id": server_id,
        "url": resolved_url,
        "title": state["title"],
        "claim_session": state["claim_session"],
        "session_name": state["session_name"],
        "session_cwd": state["session_cwd"],
        "agent": state["agent"],
        "activity": activity,
        "questions": [],
        "threads": {"open": 0, "unread": 0},
        "unread_threads": [],
    }
    path = state_home() / "page-listings" / f"{page_key(page_dir)}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    write_json(path, listing)
    return listing
