"""Reading a page's event log: every event in it, the attempts they were sent with,
and the revisions they put live, each kept as the log grows (`page_memory`).

`log.event_log` appends to it."""

import json
import os
import re
import threading
from collections.abc import Generator, Iterable, Mapping
from contextlib import contextmanager
from pathlib import Path

from leaf.base.page_memory import memo
from leaf.base.schema import REVISION_NAME
from leaf.base.state import EVENTS_FILE


def _stored_events(data: bytes, before: int = 0) -> list[dict]:
    """The events in `data` as the log stores them, private session `context`
    included, each numbered by its line as `seq`, the first being the log's line
    `before + 1`."""
    events = []
    # The log's grammar is events joined by "\n" — the writer's own separator,
    # not splitlines()'s wider class, which reads a U+2028 inside a comment's
    # text as a break and leaves half an event leading a line no parse can take.
    # Bytes, decoded per line: a crash can tear mid-character as easily as
    # mid-line (ensure_ascii=False writes multi-byte UTF-8), and one strict
    # read_text of the file would raise on the tear before any line-level
    # tolerance could reach it.
    lines = data.split(b"\n")
    if lines and lines[-1] == b"":
        lines.pop()
    for i, line in enumerate(lines):
        if not line.strip():
            continue
        try:
            event = json.loads(line.decode("utf-8"))
        except (json.JSONDecodeError, UnicodeDecodeError):
            # The final line is a concurrent append mid-flush, complete on the
            # next read. An earlier one is the tear a crash left, standing alone
            # because the next append ends it first (`event_log.end_last_line`):
            # that event's sender already saw its send fail, the seqs around it hold,
            # and there is nothing anyone could do with a fragment — so it is
            # skipped, not raised over, and the page keeps reading.
            continue
        event["seq"] = before + i + 1
        events.append(event)
    return events


def parse_events(data: bytes, before: int = 0) -> list[dict]:
    """The events in `data` as application readings take them (`_stored_events`),
    less their private session context."""
    events = _stored_events(data, before)
    for event in events:
        event.pop("context", None)
    return events


class _Read:
    """The events one page's log holds, the attempts they were sent with and the
    revisions they put live, as this process has read them so far, beside the place in
    the log they were read to."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.tail: Tail | None = None
        self.events: list[dict] = []
        self.attempts: set[str] = set()
        self.revisions: dict[int, dict] = {}

    def read_on(self, log: Path) -> None:
        """Read on to the end of `log`, under `lock`."""
        self.tail = self.tail or Tail(log)
        try:
            events = self.tail.read_on()
        except FileNotFoundError:
            # Another log from here on, read whole, or none.
            self.tail, self.events = Tail(log), []
            self.attempts, self.revisions = set(), {}
            try:
                events = self.tail.read_on()
            except FileNotFoundError:
                return
        self.events += events
        self.attempts.update(
            event["attempt"] for event in events if event.get("attempt")
        )
        # Replaced rather than added to, since readers hold it (`revision_events`). Only
        # a revision's own name counts, since the name becomes a path.
        if live := {
            event["revision"]: event
            for event in events
            if re.fullmatch(REVISION_NAME, event.get("activation", ""))
        }:
            self.revisions = self.revisions | live


@contextmanager
def _read(page_dir: Path) -> Generator[_Read]:
    """The page's kept reading of its log (`page_memory`), read on to the log's end
    and held for the block."""
    held = memo(page_dir, _Read)
    with held.lock:
        held.read_on(page_dir.resolve() / EVENTS_FILE)
        yield held


def read_events(page_dir: Path) -> list[dict]:
    """Every event in the page's log, as application readings take them
    (`parse_events`), or none where the page has no log.

    The page's memory keeps the events read so far, and each read parses only the
    lines appended since (`Tail`), so parsing costs what the log gained since the
    last read, not its length. The list is the caller's, but every reader of the
    page in this process shares its events, so none may change one in place."""
    with _read(page_dir) as held:
        return list(held.events)


def revision_events(page_dir: Path) -> Mapping[int, dict]:
    """Each revision's number and the event that put it live, in order. A revision is
    live from the moment the log holds that event, and the last one is the page."""
    with _read(page_dir) as held:
        return held.revisions


def read_stored_events(page_dir: Path) -> list[dict]:
    """Every event in the page's log as stored, private session context included,
    for the page's diagnostics (`observation_log.read_observations`)."""
    path = page_dir / EVENTS_FILE
    if not path.exists():
        return []
    return _stored_events(path.read_bytes())


def _line_start(data: bytes, n: int) -> int:
    """Where line `n + 1` of `data` starts: past its `n`th newline, or at its end."""
    at = 0
    for _ in range(n):
        at = data.find(b"\n", at) + 1
        if not at:
            return len(data)
    return at


class Tail:
    """A reader's place in one log: the file it first opened, and the bytes and lines
    it has read there.

    Each read takes only the bytes past that place, and only through the last
    newline: the line after it is an append mid-flush, whose rest a later read
    takes. Seq is the line number, so the lines read are counted whether or not they
    parse, exactly as `parse_events` counts them. A log that is another file now (a
    rename put a new one in its place), or no longer holds the last line read where it
    was read (an append took back a line it couldn't sync), is not the log this place
    is in: reading on would take its middle under the wrong seqs, so the read raises
    FileNotFoundError, as it does where the log is gone."""

    def __init__(self, log: Path) -> None:
        self.log = log
        self.inode: int | None = None
        self.read = self.lines = 0
        self.last = b""

    def read_on(self, after: int = 0) -> list[dict]:
        """The events appended since the last read, less those at or before seq
        `after`, which are counted without being parsed."""
        with open(self.log, "rb") as f:
            opened = os.fstat(f.fileno())
            self.inode = self.inode or opened.st_ino
            f.seek(self.read - len(self.last))
            held = f.read(len(self.last))
            if opened.st_ino != self.inode or held != self.last:
                raise FileNotFoundError(f"{self.log} is another file now")
            data = f.read()
        complete = data[: data.rfind(b"\n") + 1]
        unread = _line_start(complete, max(0, after - self.lines))
        events = parse_events(
            complete[unread:], self.lines + complete.count(b"\n", 0, unread)
        )
        if complete:
            self.last = complete[complete.rfind(b"\n", 0, -1) + 1 :]
        self.read += len(complete)
        self.lines += complete.count(b"\n")
        return events


def admitted_attempts(page_dir: Path, attempts: Iterable[str]) -> set[str]:
    """Which of `attempts` the page's log holds an event sent with. The log keeps every
    attempt it admitted, so an answer never lapses. The page's memory keeps the
    attempts beside the events read so far (`_read`), so asking, as each draft write
    does, costs what the log gained since the last read, not its length."""
    with _read(page_dir) as held:
        return held.attempts.intersection(attempts)
