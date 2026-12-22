"""Raw page diagnostics, with native session context captured at writing.

Application readers strip private session context before projecting or exposing
events. The developer response-time query interprets events through the current
application readers. Browser gestures, request timings and run context use
observations.jsonl.

Each `leaf` command records how long it took in every page it acted on, one
`leaf_command` observation as it exits (`record_command`), so a page says Leaf's own
share of an agent's reply on any harness. The record carries its exit status or
uncaught exception, its refusal and finding codes where refused, and the byte
count where the CLI wrote the JSON result or stream. A command acts on the pages it names: an
initialized page as a `PAGE` argument (`cli.resolve_dir`; `page init`, which
creates or re-initializes one, records nothing), an answer reference's page
(`delivery.answer_address`), or the pages a delivery it reads or acknowledges
carries (`delivery.acting_on_delivery`); each notes its page (`acting_on`). A
command that names none, as `leaf wait` watching every page a session owns,
records nothing: its time is the agent waiting, not Leaf answering. One that
names a page and then waits, as `leaf wait PAGE` does, records its own work as it
starts waiting. Harness hooks name no command pages; their time shows as delivery in the
page's pickups. A harness's watch between turns records instead when it
started and how it ended (`record_watch`), so a pickup that waited with nothing
waking the session says whether a watch ran and could read the page. A command's
time runs from its launcher's start, `bin/leaf`'s uv included, to its exit; one the
sandbox bridge runs for Claude Code is timed from the bridge's start of it.

Claude Code's pages follower records in each page the session holds that it runs
there, listing line forks for the page's rounds (`record_follower`). The line fork
notes each question Leaf gives the hooks module for it (`fork_asked`), and the line
fork, the summary fork and the turn-end check each note what came of their
fork (`fork_outcome`, `summary_fork`, `turn_end_check`), and the check notes what
came of the repair fork it started (`page_repair`), all through `note`.

A browser batch is admitted whole by `interaction-batch.schema.json`, the schema
leaf.page's Worker admits it by too (`admit_batch`). The reader skips malformed lines,
deduplicates retries and reports sequence gaps before selection. Stored ts belongs
to the host clock; observed_at and monotonic_ms belong to one browser tab.

A page's trace says which kind of control was used and when, and leaves out what was typed,
pasted or selected and every word of the page: the writer holds each browser row to the
fields the batch schema's `kept` lists (`kept`), as leaf.page's Worker does. Rows Leaf
itself writes can quote what the agent wrote or an error said, but no unsent draft.
For debugging Leaf, the key `full_trace = true` in the user's settings
(`machine.SETTINGS`) keeps browser rows whole. Even then the browser leaves out a
password field's characters, also after a show-password toggle, except in a closed
shadow root (`transport/interaction-log.js`). Each batch reads the setting, so a change
applies from the next one.

`expire_observations` runs as each page server starts, and deletes from every page the
state home knows each trace file last written over `KEPT_DAYS` ago, unless `full_trace`
is set. A file holds one UTC day's rows at most, so the first server to start once a row
is `KEPT_DAYS` and a day old deletes it.

The writer renames `observations.jsonl` into `observations/` under its lock, once the
file reaches `MAX_OBSERVATIONS_BYTES` or at the first write of a new day, and compresses
it off-lock to a `.jsonl.gz` archive, preserving every record. `read_observations` reads
archived chunks and the live file together without taking the writer lock, retrying if a
rotation changes `observations/` mid-read so a chunk is neither missed nor read twice.
"""

import contextlib
import fcntl
import gzip
import json
import os
import pwd
import re
import secrets
import shutil
import time
from collections import defaultdict
from collections.abc import Iterable, Iterator
from datetime import UTC, datetime
from functools import cache
from pathlib import Path

from leaf.base.claims import known_pages
from leaf.base.files import stray_link
from leaf.base.machine import (
    SETTINGS_FILE,
    parent_process,
    settings,
    settings_path,
)
from leaf.base.refusals import Refused
from leaf.base.schema import OBSERVATIONS_ARCHIVE_DIR, OBSERVATIONS_FILE
from leaf.base.state import aware_instant, kernel_protocol, now_iso

MAX_OBSERVATIONS_BYTES = 20 * 1024 * 1024
DAY = 24 * 60 * 60
KEPT_DAYS = 14

# The names `append_observations` and `_compress_archive` give files in `observations/`,
# which may be a directory the user had before it held a page.
ARCHIVE = re.compile(
    r"[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}\.jsonl(?:\.gz)?|\.leaf-[0-9a-f]{8}\.tmp"
)

BATCH_SCHEMA = json.loads(
    Path(__file__).with_name("interaction-batch.schema.json").read_text()
)


def _compress_archive(archive_dir: Path, pending: Path, token: str) -> None:
    """Compress a rotated `.jsonl` chunk off-lock, leaving `pending` intact on error."""
    tmp = archive_dir / f".leaf-{token}.tmp"
    try:
        compressed = gzip.compress(pending.read_bytes(), compresslevel=6)
        descriptor = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(descriptor, "wb") as stream:
            stream.write(compressed)
            stream.flush()
            os.fsync(stream.fileno())
        # The archive is as old as its newest row (`expire_observations`).
        shutil.copystat(pending, tmp)
        os.replace(tmp, pending.with_name(pending.name + ".gz"))
        pending.unlink(missing_ok=True)
    except OSError:
        with contextlib.suppress(OSError):
            tmp.unlink(missing_ok=True)


def append_observations(
    page_dir: Path, records: list[dict], *, wait: bool = True
) -> list[dict]:
    """Append a complete batch without interleaving other processes' lines.

    Diagnostics are best effort across a process crash; unlike admitted user
    decisions they do not claim disk durability in the HTTP response.
    """
    from leaf.log.event_log import jsonl_line

    stamp = now_iso()
    records = [{"ts": stamp, **record} for record in records]
    data = "".join(jsonl_line(record) + "\n" for record in records).encode()
    path = page_dir / OBSERVATIONS_FILE
    rotated: list[tuple[Path, Path, str]] = []
    while True:
        descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
        with os.fdopen(descriptor, "wb") as stream:
            fcntl.flock(stream.fileno(), fcntl.LOCK_EX | (0 if wait else fcntl.LOCK_NB))
            fd_stat = os.fstat(stream.fileno())
            try:
                path_ino = os.stat(path).st_ino
            except FileNotFoundError:
                path_ino = None
            if path_ino != fd_stat.st_ino:
                continue
            # A file system's clock can stand on another day than this process's, so
            # a file just made for these rows takes them whatever day it says.
            todays = (
                not fd_stat.st_size or fd_stat.st_mtime // DAY == time.time() // DAY
            )
            if todays:
                stream.write(data)
                stream.flush()
            if (
                not todays
                or os.fstat(stream.fileno()).st_size >= MAX_OBSERVATIONS_BYTES
            ):
                archive_dir = page_dir / OBSERVATIONS_ARCHIVE_DIR
                archive_dir.mkdir(mode=0o700, exist_ok=True)
                token = secrets.token_hex(4)
                instant = aware_instant(stamp) or datetime.now(UTC)
                prefix = instant.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")
                pending = archive_dir / f"{prefix}-{token}.jsonl"
                os.replace(path, pending)
                rotated.append((archive_dir, pending, token))
            if todays:
                break
    for archive in rotated:
        _compress_archive(*archive)
    return records


def expire_observations() -> None:
    """Delete, from every page the state home knows, each trace file last written over
    `KEPT_DAYS` ago. Delete nothing where the user's settings set `full_trace` or can't
    be read, as where a link to them leads nowhere, whether they are the ones this
    process reads or those in the account's own home: a process started with another
    `HOME` or `XDG_CONFIG_HOME`, as a test or a preview is, reads settings that don't
    speak for the pages it finds."""
    try:
        home = Path(pwd.getpwuid(os.getuid()).pw_dir)
        for path in (settings_path(), home / ".config" / SETTINGS_FILE):
            if settings(path).get("full_trace") or any(
                each.is_symlink() and not each.exists()
                for each in (path, *path.parents)
            ):
                return
    except (Refused, OSError, ValueError, KeyError):
        return
    cutoff = time.time() - KEPT_DAYS * DAY
    for page_dir in known_pages():
        if stray_link(page_dir):
            continue
        beside = (page_dir / OBSERVATIONS_ARCHIVE_DIR).glob("*")
        archives = [path for path in beside if ARCHIVE.fullmatch(path.name)]
        for path in (page_dir / OBSERVATIONS_FILE, *archives):
            with contextlib.suppress(OSError):
                if path.stat().st_mtime < cutoff:
                    path.unlink()


# The pages the running `leaf` command acts on, which its `leaf_command` record goes to.
_ACTED_ON: set[Path] = set()


def acting_on(page_dir: Path) -> None:
    """Note that this process's `leaf` command acts on `page_dir`."""
    _ACTED_ON.add(page_dir)


def launched() -> float:
    """When this `leaf` command started: its launcher's start where `bin/leaf`'s uv
    runs this process as `python -P -m leaf` with the same arguments, else this
    process's own."""
    import psutil

    process = psutil.Process()
    args = process.cmdline()[1:]
    parent = parent_process(process)
    if (
        parent is not None
        and args[:3] == ["-P", "-m", "leaf"]
        and parent.cmdline()[-len(args) :] == args
    ):
        return parent.create_time()
    return process.create_time()


def record_command(command: str, outcome: dict | None = None) -> None:
    """Record one invocation across the pages it acted on. JSON output measured
    by Leaf includes its terminating newline. A stream owned by another process
    has no byte measurement. A wait records its setup before its outcome is known.
    Process and file access may be refused without changing the command's result."""
    pages, ended = list(_ACTED_ON), time.time()
    _ACTED_ON.clear()
    if not pages:
        return
    import psutil

    from leaf.base.harness import session_harness
    from leaf.log.event_log import initialized, session_context

    try:
        started = launched()
        harness = session_harness()
        session = harness.session if harness is not None else None
        record = {
            "type": "leaf_command",
            "command": command,
            "started": datetime.fromtimestamp(started, UTC).isoformat(),
            "durationMs": round((ended - started) * 1000, 1),
            "session": session,
            **(outcome or {}),
            "context": session_context(session),
        }
    except (OSError, psutil.Error):
        return
    writable = []
    for page_dir in pages:
        with contextlib.suppress(OSError):
            if initialized(page_dir):
                writable.append(page_dir)
    note_pages(writable, record)


def record_watch(pages: list[Path], session: str, began: float, ended: str) -> None:
    """Record in each page a harness's watch between turns read when it started,
    the protocol its Leaf speaks, and how it `ended`: `woke` the session,
    `superseded` by a later watch, `server-down`, `no-pages` left to watch,
    `harness-exited`, `copy-replaced` by the copy now at its Leaf's path, whose
    watch goes on in its place (`loaded_copy.CopyReplaced`), or `stopped` by a signal or
    an error. A watch that held a page it couldn't read shows its older protocol,
    and one killed outright leaves no record. Dropped where the page can't be
    written, as `record_command` is."""
    record = {
        "type": "watch",
        "session": session,
        "started": datetime.fromtimestamp(began, UTC).isoformat(),
        "protocol": kernel_protocol(),
        "ended": ended,
    }
    note_pages(pages, record)


def record_follower(pages: list[Path], session: str) -> None:
    """Record in each page a Claude Code session's pages follower starts listing
    (`hooks.cmd_pages`) that the follower runs, holding the session's forks lane.
    Dropped where the page can't be written, as `record_command` is."""
    note_pages(pages, {"type": "follower", "session": session})


def note_pages(pages: Iterable[Path], record: dict, *, wait: bool = True) -> None:
    """One observation visible on each participating page, countable once across pages."""
    stamped = {**record, "observation": secrets.token_hex(16), "ts": now_iso()}
    for page_dir in pages:
        note(page_dir, stamped, wait=wait)


def distinct_observations(rows: Iterable[dict]) -> Iterator[dict]:
    """Collapse page copies of the same observation. An unkeyed row stands alone."""
    seen = set()
    for row in rows:
        if (identity := row.get("observation")) is not None:
            if identity in seen:
                continue
            seen.add(identity)
        yield row


def note(page_dir: Path, record: dict, *, wait: bool = True) -> None:
    """Append `record`, a diagnostic a `leaf` command writes, to the page's
    diagnostics, dropped where the page can't be written, as `record_command` is."""
    with contextlib.suppress(OSError):
        append_observations(page_dir, [{"source": "cli", **record}], wait=wait)


def admit_batch(batch: object) -> dict:
    """The browser's batch, refused whole where it fails `BATCH_SCHEMA`, so the
    local server and leaf.page take the same batches."""
    # A harness hook records diagnostics through this module and loads no schema
    # engine (`test_hook_registration`), so only admission imports one.
    from leaf.source.registry.schema import schema_error

    if error := schema_error(BATCH_SCHEMA, batch):
        raise ValueError(f"interaction batch: {error}")
    assert isinstance(batch, dict)
    return batch


def _kept_fields(fields: dict, values: dict) -> dict:
    """What the `kept` schemas `fields` hold of `values`, each by its name."""
    held = {name: _kept(fields.get(name, {}), value) for name, value in values.items()}
    return {name: value for name, value in held.items() if value is not None}


def _kept(schema: dict, value: object) -> object | None:
    """What the `kept` schema `schema` holds of `value`, or None for nothing."""
    match value:
        case dict():
            return _kept_fields(schema.get("properties", {}), value) or None
        case list():
            items = [_kept(schema.get("items", {}), item) for item in value]
            return [item for item in items if item is not None] or None
        case str() if "pattern" in schema:
            matched = re.match(schema["pattern"], value)
            return matched and matched[0]
        case bool():
            return value if schema.get("type") == "boolean" else None
        case int() | float():
            return value if schema.get("type") == "number" else None
        case _:
            return None


def kept(entries: list[dict]) -> list[dict]:
    """What a page's trace keeps of an admitted batch's `entries`: all of it where the
    user set `full_trace`, and otherwise the fields every entry carries and what
    `BATCH_SCHEMA`'s `kept` holds of the rest. Settings that can't be read keep no
    more than unset ones."""
    try:
        if settings().get("full_trace"):
            return entries
    except (Refused, OSError, ValueError):
        pass
    carried = BATCH_SCHEMA["properties"]["entries"]["items"]["required"]
    listed = BATCH_SCHEMA["$defs"]["kept"]["properties"]
    return [
        {
            **{name: entry[name] for name in carried},
            **_kept_fields(listed, entry),
        }
        for entry in entries
    ]


def client_records(tab: str, page: str, entries: list[dict]) -> list[dict]:
    """An admitted batch's observations with their host-owned identity.

    The browser's wall clock stays `observed_at`; stored `ts` is host receipt
    time for every source. Duration calculations use the browser's monotonic
    clock within its tab. Diagnostic payload fields remain open.
    """
    return [
        {
            **{key: value for key, value in entry.items() if key != "ts"},
            "source": "client",
            "tab": tab,
            "page": page,
        }
        for entry in entries
    ]


def observation_time(value: str) -> datetime:
    """Read a timestamp in Leaf's date-time format (`state.aware_instant`)."""
    if (instant := aware_instant(value)) is None:
        raise ValueError(f"{value!r} is not an RFC 3339 time with its timezone offset")
    return instant


@cache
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
    """Read archived chunks and the live trace as one consistent snapshot, retrying
    if a rotation changes `observations/` while reading."""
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
    gaps: bool = True,
) -> list[dict]:
    """Read host-ordered diagnostics, preserving retry identity and loss evidence.

    The end cutoff defines observed history; deduplication and gap detection
    precede start, tab and type filtering. Each browser sequence
    names one observation. Missing sequences are visible even under a type
    filter unless ``gaps=False`` (which skips decoding non-matching lines when
    ``types`` is given, for callers that do not read ``interaction_gap``).
    Server/developer records belong to no browser tab; `tab` selects one tab's
    records by the id its batches carry.
    """
    from leaf.base.event_reader import read_stored_events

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
        if (gaps or not want or "event" in want)
        else []
    )
    obs_types = tuple(sorted(want - {"event"})) if (not gaps and want) else ()
    if gaps or not want or obs_types:
        pattern = _type_pattern(obs_types) if obs_types else None
        for line in _trace_lines(page_dir, pattern):
            try:
                lines.append(json.loads(line))
            except (json.JSONDecodeError, UnicodeDecodeError):
                continue
    records = []
    seen = set()
    tabs = defaultdict(list)
    for row in lines:
        if not gaps and want and row.get("type") not in want:
            continue
        stamp = observation_time(row["ts"])
        if until is not None and stamp >= until:
            continue
        if row["source"] == "client":
            key = (row["tab"], row["sequence"])
            if key in seen:
                continue
            seen.add(key)
            if gaps:
                tabs[row["tab"]].append(row)
        records.append((stamp, row))
    for rows in tabs.values():
        previous = 0
        for row in sorted(rows, key=lambda row: row["sequence"]):
            if row["sequence"] > previous + 1:
                records.append(
                    (
                        observation_time(row["ts"]),
                        {
                            "source": "reader",
                            "type": "interaction_gap",
                            "ts": row["ts"],
                            "tab": row["tab"],
                            "page": row["page"],
                            "sequence": previous + 1,
                            "through": row["sequence"] - 1,
                        },
                    )
                )
            previous = row["sequence"]
    dated = sorted(
        (stamp, row.get("sequence", 0), index, row)
        for index, (stamp, row) in enumerate(records)
    )
    return [
        row
        for stamp, _, _, row in dated
        if (tab is None or row.get("tab") == tab)
        and (since is None or stamp >= since)
        and (not want or row["type"] in want or row["source"] == "reader")
    ]
