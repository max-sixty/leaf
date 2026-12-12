"""Session lifecycle authority (`SESSION`) and per-session runtime observations
(`SESSION_RUNTIME`).

One atomic lifecycle record owns harness lifetime, generation, turn identity and
dated opening/ending evidence. Claims reference its generation; ending the generation
invalidates them without page discovery, page locks or claim rewrites. Desktop
instance unloading closes observations while retaining chat ownership. A session's
end removes the files nothing will read again (`_retire`).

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

Hook and runtime observations (`SESSION_RUNTIME`) live in a separate record under
the same session lock so routine hook writes do not bump `SESSION`'s file stamp or
compare-and-swap revision. `end_session` and `end_harness_instance` retire runtime
observations alongside lifecycle transitions, and `note_pointed` validates against
the current lifecycle record under that shared lock.

The session lock also serializes Codex transport reservation, making its
revision a compare-and-swap token for observations. Lock order is page then
session. Session transitions never acquire page locks or call an external harness;
only short state publications and reservations run under the session lock.
"""

from __future__ import annotations

import fcntl
import os
import secrets
import time
from collections.abc import Callable
from datetime import datetime, timedelta
from pathlib import Path
from typing import TYPE_CHECKING, Literal

from leaf.base import state
from leaf.base.claims import held_claims
from leaf.base.state import (
    STRING,
    TIME,
    Record,
    described,
    flocked,
    now_iso,
    object_schema,
    session_file,
    session_key,
    sessions_home,
    still_named,
)

if TYPE_CHECKING:
    from typing import TypeGuard

# How long the status line may stand unrenewed while the agent works before a tool
# boundary reminds it, and how often a tool boundary checks.
STATUS_RENEWAL = timedelta(minutes=2)
# Its lifecycle outlives its instance while a claim reads it (`_retire`).
SESSION_SUFFIX = "lifecycle"
# Its hook and runtime observations (`SESSION_RUNTIME`).
RUNTIME_SUFFIX = "runtime"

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
                "working_since": described(
                    "When the session's current run of work began: the first turn "
                    "opened since a turn closed with no background work running on "
                    "(`advance_turn`), or when the harness's record last proved that "
                    "nothing ran (`end_run`); null once a turn has so closed.",
                    _TIME_OR_NONE,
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
    since=66,
)


def session_lock_path(session_id: str) -> Path:
    return session_file(session_id, "delivery.lock")


SESSION_RUNTIME = Record(
    "session-runtime",
    described(
        "One harness session's hook and runtime observations, in the state home's "
        "`sessions/<digest>.runtime` (`session_file`): whether its hooks ran in this "
        "instance, the Leaf root its hooks last ran, when its tool boundaries last "
        "checked status lines, and the pages a hook pointed its open turn at.",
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
    since=71,
)


def session_runtime(session_id: str) -> dict | None:
    """The session's hook and runtime observations (`SESSION_RUNTIME`), or None
    where none stand."""
    return SESSION_RUNTIME.read(session_file(session_id, RUNTIME_SUFFIX))


def hooks_run_here(session_id: str) -> bool:
    """Whether the session's hooks last ran this Leaf (`record_hook_seen`); no hook
    having run, or one of a Leaf that keeps this record at another shape, reads as
    no."""
    record = session_runtime(session_id)
    root = record.get("root") if record else None
    return root is not None and Path(root) == state.PLUGIN_ROOT


def _update_runtime(
    session_id: str,
    change: Callable[[dict], dict | None],
    *,
    deadline: float | None = None,
) -> bool:
    """Apply `change` to `session_id`'s runtime record under its session lock.

    `change` receives the current record (or `{}`) and returns the replacement
    record, or None to write nothing. Returns whether a write ran; a session
    lock still held at `deadline` returns False."""
    try:
        with flocked(session_lock_path(session_id), deadline=deadline):
            current = session_runtime(session_id) or {}
            updated = change(current)
            if updated is None or updated == current:
                return False
            SESSION_RUNTIME.write(session_file(session_id, RUNTIME_SUFFIX), updated)
            return True
    except TimeoutError:
        return False


def _retire_runtime_locked(session_id: str) -> None:
    """Drop per-instance runtime observations while keeping `root`: a session whose
    generation outlives its instance, as a desktop Codex chat's or a background
    job's does, still has its pages renewed by the copy that replaces its own in
    place (`vendoring.renew_held`). Removes the runtime record altogether when
    `root` is absent. The caller holds `session_lock_path`."""
    record = session_runtime(session_id)
    if record is None:
        return
    root = record.get("root")
    if not root:
        SESSION_RUNTIME.remove(session_file(session_id, RUNTIME_SUFFIX))
    elif record != {"root": root}:
        SESSION_RUNTIME.write(session_file(session_id, RUNTIME_SUFFIX), {"root": root})


def record_hook_seen(session_id: str, root: Path | None = None) -> bool:
    """Record in one check (and at most one write) that a Leaf hook ran for this
    session from `root`, and return whether the session's hooks last ran another
    root, or none this Leaf's record names, as at the first hook of a process that
    loaded another copy.

    An unchanged observation costs a single read and takes no lock. Updating
    replaces the runtime record atomically under the session lock."""
    resolved = str((state.PLUGIN_ROOT if root is None else root).resolve())
    existing = session_runtime(session_id) or {}
    moved = existing.get("root") != resolved
    if moved or existing.get("hooks") is not True:
        _update_runtime(
            session_id, lambda cur: {**cur, "hooks": True, "root": resolved}
        )
    return moved


def hooks_ran(session_id: str) -> bool:
    """Whether the harness has run a Leaf hook for this session in this instance. A
    harness whose hooks can carry input carries it only where they run: a session
    launched without the plugin's hooks, with hooks disabled, or whose hooks read
    another state home never marks this one."""
    record = session_runtime(session_id)
    return bool(record and record.get("hooks"))


def _status_due(record: dict | None) -> bool:
    checked = record.get("status_checked_at") if record else None
    return checked is None or time.time() - checked >= STATUS_RENEWAL.total_seconds()


def take_status_check(session_id: str, *, deadline: float | None = None) -> bool:
    """Claim this renewal interval's status-line check (`hook_transport.status_reminders`),
    returning True at most once each `STATUS_RENEWAL`.

    An interval still fresh costs a single unlocked read, so tool hooks import no
    page model when nothing is due. A session lock held past `deadline` skips
    rather than waiting past the hook's timeout."""
    if not _status_due(session_runtime(session_id)):
        return False
    return _update_runtime(
        session_id,
        lambda cur: (
            {**cur, "status_checked_at": time.time()} if _status_due(cur) else None
        ),
        deadline=deadline,
    )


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

    def add_pages(cur: dict) -> dict | None:
        lifecycle = session_record(session_id)
        if (
            lifecycle is None
            or lifecycle["turn"] != turn
            or lifecycle["turn_opened"] != opened
        ):
            return None
        previous = cur.get("pointed")
        noted = (
            previous["pages"]
            if previous is not None
            and previous["turn"] == turn
            and previous["opened"] == opened
            else {}
        )
        return {
            **cur,
            "pointed": {
                "turn": turn,
                "opened": opened,
                "pages": {**noted, **pages},
            },
        }

    _update_runtime(session_id, add_pages, deadline=deadline)


def session_record(session_id: str) -> dict | None:
    """The session's lifecycle, or None for a session this Leaf has no record of,
    as for one a Leaf of another `SESSION` shape recorded."""
    return SESSION.read(session_file(session_id, SESSION_SUFFIX))


def write_session(record: dict) -> dict:
    return SESSION.write(
        session_file(record["id"], SESSION_SUFFIX),
        {**record, "revision": record["revision"] + 1},
    )


SessionPhase = Literal["unstarted", "open", "closed", "ended"]


def session_phase(record: dict | None) -> SessionPhase | None:
    """The one phase `record` encodes (`unstarted`, `open`, `closed`, `ended`),
    or None where there is no record. Accepts both session records and claim
    readings (`service.claim_reading`, which omit `ended`)."""
    if record is None:
        return None
    if record.get("ended") is not None:
        return "ended"
    if record["turn_closed"] is not None:
        return "closed"
    if record["turn"] is not None:
        return "open"
    return "unstarted"


def session_live(record: dict | None) -> TypeGuard[dict]:
    """Whether the record names a session that has not ended, whose generation may
    still open turns and own claims."""
    return session_phase(record) not in (None, "ended")


def turn_open(record: dict | None, turn_id: str | None = None) -> TypeGuard[dict]:
    """Whether the record's latest turn is open, and is `turn_id` where one is named.

    A record with no turn yet has none open, and an ended one closed its turn as it
    ended, so this reads a claim's view of the record as well as the record."""
    return (
        session_phase(record) == "open"
        and record is not None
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
    """Whether the validated native chat source still exists.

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
        "working_since": None,
        "revision": 0,
        "provider": False,
        "lifetime": lifetime,
    }


def ensure_session(session_id: str, lifetime: dict) -> dict:
    """Claim into the active generation, or create a new lifetime after ending.

    A desktop Codex chat keeps its validated transcript when a new generation
    takes over. The new generation starts a new turn.
    """
    with flocked(session_lock_path(session_id)):
        record = session_record(session_id)
        if session_live(record):
            if record["lifetime"] == lifetime:
                return record
            if not record["lifetime"]:
                return write_session({**record, "lifetime": lifetime})
        next_record = new_session(session_id, lifetime)
        if lifetime.get("chat") and record and "transcript_path" in record:
            next_record["transcript_path"] = record["transcript_path"]
        opened = now_iso()
        next_record.update(
            turn=secrets.token_hex(8), turn_opened=opened, working_since=opened
        )
        return write_session(next_record)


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
    background: bool = False,
) -> dict | None:
    """Publish a turn observation under the caller's session lock, or return None
    where the record refuses it.

    Every opening passes through here, so this holds the rule the openings share: a
    turn id the record holds closed never reopens. Unknown-id harnesses reuse their
    open turn and mint a new identity after its ending. Callback callers validate the
    existing identity before calling this; prompts and guarded provider starts
    introduce a known replacement. A provider transcript observation supplies
    its own timestamp so reading old evidence does not renew its lifetime.

    `working_since` dates the session's run of work, which a start holds within
    (`activity.start_holds`). Only a close ends the run, and one at which the harness
    says a background agent or command of the session's runs on past the turn
    (`background`, `Harness.background_runs`) ends none. An opening carries on the run
    it finds, or begins one. So a turn that ended unseen, as Escape or a failed
    request ends one with no Stop, hands its run to the turn that follows, whose close
    says what still runs, unless the harness's record proves nothing does (`end_run`)."""
    at = observed_at or now_iso()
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
            "turn_opened": at,
            "turn_closed": None,
            "working_since": record["working_since"] or at,
            "provider": provider,
        }
    else:
        if turn_id is not None and turn_id != record["turn"]:
            return None
        working_since = record["working_since"] if background else None
        record = {**record, "turn_closed": at, "working_since": working_since}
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
    background: bool = False,
) -> bool:
    """Close the session's turn; `background` says whether the harness saw the
    session's background work run on past it (`advance_turn`). `ended_at` is when
    the harness saw the turn end, in POSIX seconds, for a close that reaches here
    later: a turn a prompt opened or renewed since then is a newer one, which an
    unnamed close must not end, and a turn already closed keeps the close it has."""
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
        return (
            advance_turn(session_id, turn_id, running=False, background=background)
            is not None
        )


def end_run(session_id: str) -> None:
    """End the session's run of work where its harness's record proves nothing of it
    runs (`wake.wake_interrupted`): the next turn carries on no start written before
    now (`activity.start_holds`). The run is dated anew rather than cleared, which only
    a close does, so the last turn still reads as one its work ran on past, and what it
    started as having lapsed since (`wake.left_owed`)."""
    with flocked(session_lock_path(session_id)):
        record = session_record(session_id)
        if (
            session_live(record)
            and (began := record["working_since"]) is not None
            and datetime.fromisoformat(began)
            <= datetime.fromisoformat(record["turn_closed"] or record["turn_opened"])
        ):
            write_session({**record, "working_since": now_iso()})


def acting_turn(session: str | None) -> str | None:
    """The turn a write of `session` acts in: its live record's, on any page,
    whether or not the session holds it yet; None where Leaf keeps no live record
    of the session. A command acts in the session's turn whoever ran it, a subagent
    the session spawned included."""
    record = session_record(session) if session else None
    return record["turn"] if session_live(record) else None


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
        write_session(
            {**record, "ended": ended, "turn_closed": record["turn_closed"] or ended}
        )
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
    observations, and ends the session's run of work (`working_since`), since the
    background work a turn's close carried ran in the instance.
    """
    if not session_id or not _session_paths(session_id):
        return
    with flocked(session_lock_path(session_id)):
        record = session_record(session_id)
        if record and record["lifetime"] and "pid" not in record["lifetime"]:
            if not turn_closed(record):
                advance_turn(session_id, record["turn"], running=False)
            elif record["working_since"] is not None:
                write_session({**record, "working_since": None})
            _retire_runtime_locked(session_id)
            return
        _end_session(session_id)
