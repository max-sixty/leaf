"""Append-only event storage, locking, attempt identity, and following a log.

Stored events carry private native session context. It shares the event's durable
append and is stripped from application readings (`event_reader`), returned records and
attempt comparisons.
"""

import json
import os
import secrets
import signal
import sys
from collections.abc import Callable, Iterator
from copy import deepcopy
from pathlib import Path

from leaf.base.event_reader import Tail, read_events
from leaf.base.files import file_stamp
from leaf.base.findings import Finding, Rejected
from leaf.base.leases import release_on_termination
from leaf.base.refusals import Refused
from leaf.base.sessions import session_record
from leaf.base.state import EVENTS_FILE, json_bytes, replace_bytes
from leaf.source.registry.kernel import kernel_event_ownership, kinds_declaring


def jsonl_line(event: dict) -> str:
    """One event as one physical line. U+2028, U+2029 and U+0085 are legal raw in
    JSON strings and line breaks to any splitlines()-shaped reader, so they are
    written as escapes — a pasted comment carrying one must not decide where an
    event ends. The log's own reader splits on the "\\n" the writer puts between
    events either way; the escape is for what `page events` prints, which stays one
    event per line for every consumer. json.dumps escapes every other line-breaking
    character on its own."""
    line = json.dumps(event, ensure_ascii=False)
    for ch in "\u2028\u2029\u0085":
        line = line.replace(ch, f"\\u{ord(ch):04x}")
    return line


def write_json_line(record: dict) -> int:
    """Flush one JSON record to stdout and return its exact UTF-8 byte count."""
    import click

    line = (jsonl_line(record) + "\n").encode()
    click.echo(line, nl=False)
    return len(line)


def print_json(record: dict) -> int:
    """Print the one object a command answers with, as `write_json_line` does, but
    indented for a person reading it in a terminal. An agent gets the line, since
    indenting adds a third to a page's state. A terminal alone doesn't tell the two
    apart: Antigravity runs its agent's commands in one."""
    import click

    from leaf.base.harness import session_harness

    if not (sys.stdout and sys.stdout.isatty()) or session_harness() is not None:
        return write_json_line(record)
    indented = json_bytes(record, indent=2)
    click.echo(indented, nl=False)
    return len(indented)


class EventRefused(Rejected):
    """The append door turned one event down, on the one finding that says why.

    Raised by `event_contracts`, which admits every event, and
    answered by the browser's endpoint as an event rejection.
    The finding carries the refused event's `kind` beside what it names."""

    def __init__(self, finding: Finding, event: dict):
        super().__init__([finding.but(values={"kind": event.get("kind")})])


class AttemptConflict(EventRefused):
    """One browser attempt was reused for a different event payload."""


# The envelope the append lease itself assigns. Admission validates the complete
# record, so pre-admission shape checks supply representative envelope fields.
# Semantic admission allocates the real identity before folding the candidate.
# A caller supplying an envelope field is held to the contract's reading of it.
APPEND_STAMPED = {"id": "pending", "ts": "pending", "seq": 1}


def _attempt_payload(event: dict) -> dict:
    # Kind is part of the command. Only fields the server assigns disappear from
    # the equality check: the append envelope, what admission derives, the author
    # each writer stamps, and the activation a revision write names with what it
    # records of the revision it replaces.
    left_out = {
        *APPEND_STAMPED,
        *kernel_event_ownership()["derived"],
        "author",
        "activation",
        "replaced",
        "moved",
    }
    # A message's draft keeps one attempt in every tab and across a reload, so the same
    # words can come again from another revision, with other sections in view. In any
    # other kind the revision is part of the command, as `seen` records it.
    if event["kind"] in kinds_declaring("message"):
        left_out |= {"revision", "viewing"}
    return {key: value for key, value in event.items() if key not in left_out}


def matching_attempt(events: list[dict], event: dict) -> dict | None:
    """The record an earlier send of `event`'s attempt left in `events`, or None
    where none did. The same attempt sent with another payload raises
    `AttemptConflict`. The append door reads it under the log's lease
    (`event_contracts.append_admitted`)."""
    attempt = event.get("attempt")
    if not attempt:
        return None
    for existing in events:
        if existing.get("attempt") != attempt:
            continue
        if _attempt_payload(existing) != _attempt_payload(event):
            raise AttemptConflict(
                Finding("attempt-conflict", values={"attempt": attempt}), event
            )
        return deepcopy(existing)
    return None


def logged_ids(events: list[dict]) -> set[str]:
    """Every event identity the log holds. A command's ID names a widget or a message
    in one address space, so markup may not take one (`ids-taken-by-events`)."""
    return {event["id"] for event in events if "id" in event}


def new_event_id(events: list[dict]) -> str:
    """An unused page-local identity, allocated under the append lease.

    Eight hex characters stay short enough to read and retype. Uniqueness comes
    from checking the held log, not their width; a harness pairs the id with its page.
    Admission allocates it before semantic folding and storage keeps that identity.
    """
    taken = logged_ids(events)
    while True:
        candidate = secrets.token_hex(4)
        if candidate not in taken:
            return candidate


def only_newline_missing(f) -> bool:
    """Whether the log ends in a whole record that a crash cut off from its newline,
    which a transaction ends before it reads the log (`transaction.PageTransaction`).

    A fragment is left as it stands until an append ends it. Ending one needs room,
    and a page has to open on the full disk that tore its log."""
    if not f.seek(0, os.SEEK_END):
        return False
    f.seek(-1, os.SEEK_END)
    if f.read(1) == b"\n":
        return False
    f.seek(0)
    try:
        json.loads(f.read().rpartition(b"\n")[2])
    except ValueError:
        return False
    return True


def end_last_line(f) -> None:
    """End the log's last line, under its exclusive lease, before an append and
    before a transaction reads a log with only a newline missing
    (`only_newline_missing`).

    A crash can tear an append mid-line: a power cut, or SIGKILL during a long
    write. The line discipline is the writer's, so the lease holder restores it.
    Without this, the next event glues onto the torn fragment and one lost event
    becomes an unreadable line mid-file. And a reader takes only whole lines
    (`Tail`), so a record the tear left complete but for its newline would stay
    unread, and a retry of its attempt would be appended again."""
    f.seek(0, os.SEEK_END)
    if f.tell():
        f.seek(-1, os.SEEK_END)
        if f.read(1) != b"\n":
            f.write(b"\n")
            f.flush()


def append_records_unlocked(
    f, records: list[dict], events: list[dict], context: Callable[[dict], dict | None]
) -> list[dict]:
    """Append `records`, each with its `id` and `ts`, in one write, storing beside each
    the session `context` gives it, while the caller holds this log file's exclusive
    lease. A write that fails, as on a full disk, leaves the log as it was, so the
    records land together or not at all.

    Attempt identity is the append door's (`event_contracts.append_admitted`): it
    reads the log under this same lease before its gates, so two server threads
    cannot both observe an attempt's absence and append it twice."""
    if taken := logged_ids(events) & {record["id"] for record in records}:
        raise ValueError(f"event ids already exist: {sorted(taken)}")
    end_last_line(f)
    f.seek(0)
    before = f.read().count(b"\n")
    lines = []
    for record in records:
        stored = {key: value for key, value in record.items() if key != "seq"}
        if (session := context(record)) is not None:
            stored["context"] = session
        lines.append(jsonl_line(stored) + "\n")
    data = "".join(lines).encode()
    end = f.seek(0, os.SEEK_END)
    # Synced before the caller is told it landed: an event is a decision, the
    # sender's 200 (or a CLI exit 0) is the claim it is kept, and events are rare
    # enough that a sync per append costs nothing. On macOS the sync ends in the
    # drive's cache, so a power cut can still lose the last events (fsync(2)). Written
    # past the file's buffer, which would write what a failure left in it again.
    try:
        written = 0
        while written < len(data):
            written += os.pwrite(f.fileno(), data[written:], end + written)
        os.fsync(f.fileno())
    except OSError:
        os.ftruncate(f.fileno(), end)
        raise
    # The records as every reader reads them back: seq is the line number, which the
    # stored line does not carry.
    return [
        {**record, "seq": seq} for seq, record in enumerate(records, start=before + 1)
    ]


def initialized(page_dir: Path) -> bool:
    """Whether `page_dir` is an initialized page, which is whether its event log is
    a file.

    `page init` writes the log last and whole (`start_log`), after the package
    copies and the layer record, so a directory without a log is not yet a page,
    whatever else it holds. A lock on the log opens it without creating it
    (`state.flocked`), so a transaction racing the page's deletion can't make the
    directory a page again."""
    return (page_dir / EVENTS_FILE).is_file()


def start_log(page_dir: Path, events: list[dict] | tuple[dict, ...] = ()) -> None:
    """Start a page's log holding `events`, each already admitted, in order: empty
    for a page `page init` starts, or a sample's starting history (`samples`). It is
    written whole, since its inode marks the page `initialized`."""
    stored = "".join(
        jsonl_line({key: value for key, value in event.items() if key != "seq"}) + "\n"
        for event in events
    )
    replace_bytes([(page_dir / EVENTS_FILE, stored.encode(), False)])


def session_context(session: str | None, claim: dict | None = None) -> dict | None:
    """Capture native session metadata as it stands at the write boundary."""
    if session is None:
        return None
    from leaf.base.harness import session_harness

    owner = claim if claim and claim["id"] == session else None
    writer = session_harness() if owner is None else None
    lifecycle = session_record(session)
    return {
        "harness": owner["harness"]
        if owner
        else writer.name
        if writer and writer.session == session
        else None,
        "cwd": owner.get("cwd") if owner else None,
        "transcript_path": lifecycle.get("transcript_path") if lifecycle else None,
        "turn": lifecycle["turn"] if lifecycle else None,
        "provider": lifecycle["provider"] if lifecycle else None,
    }


def follow_events(page_dir: Path, after: int) -> Iterator[dict]:
    """Every event after seq `after`, then each one appended from here on, forever.

    It waits on the page's native subscription (`file_changes.page_changes`), so an
    event any process appends wakes it, and each wake compares the log's own stamp
    with the one taken before the last read. A moved stamp reads on from the
    follower's place in the log (`Tail`), and a log that is another file now or
    gone ends the follower.
    """
    # Only a follower waits on the page's changes, so the log's other readers, the
    # cold hooks among them, don't load the page's inputs.
    from leaf.log.file_changes import page_changes

    log = page_dir / EVENTS_FILE
    gone = FileNotFoundError(f"{log} is gone")
    tail = Tail(log)
    stamp = file_stamp(log)
    while True:
        if stamp is None:
            raise gone
        try:
            events = tail.read_on(after)
        except FileNotFoundError:
            raise gone from None
        yield from events
        seen = stamp
        while (stamp := file_stamp(log)) == seen:
            # The generation is taken before the stamp it confirms, so an append
            # between the two still ends the wait.
            changes, generation = page_changes(page_dir)
            if file_stamp(log) == seen:
                # A signal may reach a watcher thread while Python's main thread
                # waits here, leaving its handler pending until this wait ends.
                changes.wait(generation, 1.0)


def cmd_events(
    page_dir: Path, after: int, write: Callable[[dict], None], *, follow: bool = False
) -> None:
    """Print each event after `after` as the log reads back, and with `follow` each
    one appended from then on, until stopped.

    A reader that goes away is the ordinary end rather than a failure, whether
    `head` closed the pipe or a follower's consumer stopped it: SIGINT, SIGTERM, and
    a closed stdout all exit 0. Each line is flushed as it is printed, since a
    follower's stdout is a pipe whose reader waits on that line.
    """
    release_on_termination((signal.SIGINT, signal.SIGTERM), status=0)
    records = (
        follow_events(page_dir, after)
        if follow
        else (event for event in read_events(page_dir) if event["seq"] > after)
    )
    try:
        for event in records:
            write(event)
    except BrokenPipeError:
        # The interpreter flushes stdout again on exit, into the same closed pipe.
        os.dup2(os.open(os.devnull, os.O_WRONLY), sys.stdout.fileno())
        sys.exit(0)
    except FileNotFoundError as error:
        raise Refused(str(error)) from error
