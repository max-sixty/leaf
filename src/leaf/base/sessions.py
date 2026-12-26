"""Session lifecycle authority (`SESSION`) and per-session runtime observations
(`SESSION_RUNTIME`).

One atomic lifecycle record owns the session's owner, generation, turn identity and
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

A record's revision is a compare-and-swap token for observations: a hook or Codex's
adapter that read the session acts only while the record still stands as it read it.
Lock order is page then
session. Session transitions never acquire page locks; only short state
publications and the commit's `claim_is_active` check
(`transaction.PageTransaction.publish`) run under the session lock.
"""

from __future__ import annotations

import fcntl
import os
import secrets
from collections.abc import Callable, Mapping
from datetime import datetime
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
    flocked_descriptor,
    now_iso,
    object_schema,
    record_since,
    session_file,
    session_key,
    sessions_home,
    still_named,
)

if TYPE_CHECKING:
    from typing import TypeGuard

# Its lifecycle outlives its instance while a claim reads it (`_retire`).
SESSION_SUFFIX = "lifecycle"
# Its hook and runtime observations (`SESSION_RUNTIME`).
RUNTIME_SUFFIX = "runtime"

# Each kind of owner in the server's record, beside this record's key and the field that
# holds its value.
_OWNERS = {
    "pid": ("pid", "pid"),
    "antigravity": ("antigravity", "pid"),
    "app-server": ("app_server", "pid"),
    "job": ("job", "dir"),
    "app": ("app", "recordPath"),
}


class _SessionRecord(Record):
    """The server's `SESSION_LIFECYCLE` (`server/agents/schemas.ts`), under the names
    the Python that is left reads it by."""

    def read(self, path: Path) -> dict | None:
        stored = super().read(path)
        if stored is None:
            return None
        owner, turn = stored["owner"], stored["turn"]
        if owner["kind"] in _OWNERS:
            key, field = _OWNERS[owner["kind"]]
            kept = {key: owner[field]}
        else:
            kept = {"chat": True} if owner["kind"] == "codex-chat" else {}
        return {
            "id": stored["id"],
            "generation": stored["generation"],
            "revision": stored["revision"],
            "began": stored["beganAt"],
            "ended": stored["endedAt"],
            "provider": stored["providerNamedTurns"],
            "turn": turn.get("id"),
            "turn_opened": turn.get("openedAt"),
            "turn_closed": turn.get("closedAt"),
            "owner": kept,
        } | (
            {"transcript_path": stored["transcriptPath"]}
            if "transcriptPath" in stored
            else {}
        )

    def stored(self, value: Mapping) -> dict:
        turn: dict = {"kind": "unstarted"}
        if value["turn_closed"] is not None:
            turn = {
                "kind": "closed",
                "id": value["turn"],
                "openedAt": value["turn_opened"],
                "closedAt": value["turn_closed"],
            }
        elif value["turn"] and value["turn_opened"] is not None:
            turn = {
                "kind": "open",
                "id": value["turn"],
                "openedAt": value["turn_opened"],
            }
        owner = {"kind": "codex-chat" if "chat" in value["owner"] else "unowned"}
        for kind, (key, field) in _OWNERS.items():
            if key in value["owner"]:
                owner = {"kind": kind, field: value["owner"][key]}
        return super().stored(
            {
                "id": value["id"],
                "generation": value["generation"],
                "revision": value["revision"],
                "beganAt": value["began"],
                "endedAt": value["ended"],
                "providerNamedTurns": value["provider"],
                "owner": owner,
                "turn": turn,
            }
            | (
                {"transcriptPath": value["transcript_path"]}
                if "transcript_path" in value
                else {}
            )
        )


def _kinds(**kinds: dict) -> dict:
    """An object whose `kind` is one of these names, with that kind's own fields."""
    return {
        "anyOf": [
            object_schema({"kind": {"const": kind.replace("_", "-")}, **fields})
            | {"additionalProperties": False}
            for kind, fields in kinds.items()
        ]
    }


_TIME_OR_NONE = {"anyOf": [{"type": "null"}, TIME]}
_PID = {"pid": {"type": "integer"}}
SESSION = _SessionRecord(
    "session",
    described(
        "One harness session's lifecycle, in the state home's "
        "`sessions/<digest>.lifecycle` (`session_file`): the owner it lives by, "
        "whether it has ended, and its current turn.",
        object_schema(
            {
                "id": described("The harness's own session id.", STRING),
                "generation": described(
                    "Replaced when a claim made before can no longer name this "
                    "lifetime.",
                    STRING,
                ),
                "endedAt": described(
                    "When the session ended, or null while it lives.", _TIME_OR_NONE
                ),
                "turn": described(
                    "The session's latest turn: `unstarted` before its first and after "
                    "a resume (`take_up_session`), `open` since it opened or was last "
                    "renewed, or `closed`.",
                    _kinds(
                        unstarted={},
                        open={"id": STRING, "openedAt": TIME},
                        closed={
                            "id": {"type": ["string", "null"]},
                            "openedAt": _TIME_OR_NONE,
                            "closedAt": TIME,
                        },
                    ),
                ),
                "beganAt": described(
                    "When this generation began or was last taken up again "
                    "(`take_up_session`). A start the session wrote holds only from "
                    "then on (`activity.start_holds`), so what it had started before "
                    "it ended stays put down.",
                    TIME,
                ),
                "revision": described(
                    "Incremented by every write (`write_session`).",
                    {"type": "integer", "minimum": 1},
                ),
                "providerNamedTurns": described(
                    "Whether the harness, rather than Leaf, names the turn.",
                    {"type": "boolean"},
                ),
                "owner": described(
                    "What keeps the session alive (`Harness.owner`), as "
                    "`harness.owner_lives` reads it: nothing yet, the process, a "
                    "background job's record, the Claude desktop app's record of the "
                    "session, a desktop Codex chat's native source "
                    "(`transcriptPath`), an Antigravity language server or CLI "
                    "process whose conversation has not been archived or deleted, or "
                    "the App Server process an embedded session's thread runs in.",
                    _kinds(
                        unowned={},
                        pid=_PID,
                        antigravity=_PID,
                        app_server=_PID,
                        job={"dir": STRING},
                        app={"recordPath": STRING},
                        codex_chat={},
                    ),
                ),
            },
            {
                "transcriptPath": described(
                    "The native chat a desktop Codex session's owner stands on "
                    "(`codex.chat_exists`).",
                    STRING,
                ),
            },
        ),
    ),
    since=70,
)


def session_lock_path(session_id: str) -> Path:
    return session_file(session_id, "delivery.lock")


SESSION_RUNTIME = Record(
    "session-runtime",
    described(
        "One harness session's hook and runtime observations, in the state home's "
        "`sessions/<digest>.runtime` (`session_file`): whether its hooks ran in this "
        "instance, the Leaf root its hooks last ran, the pages a hook pointed its open "
        "turn at, what a watch last woke it for, and since when a dialog in its own "
        "terminal has held its turn.",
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
                "last_wake": described(
                    "When a watch or a nudge last woke the session, and the ending of "
                    "its turn that it answered (`presence.turn_ending`).",
                    object_schema({"at": TIME, "ending": STRING}),
                ),
                "woken": described(
                    "By page, the newest event of the input a watch or a nudge last "
                    "woke the session for, and how many times (`count_input_wake`).",
                    {
                        "type": "object",
                        "additionalProperties": object_schema(
                            {"newest": STRING, "wakes": {"type": "integer"}}
                        ),
                    },
                ),
                "dialog": described(
                    "When a dialog the user answers in the session's own terminal was "
                    "first seen open, absent while none is (`note_dialog`).",
                    TIME,
                ),
            },
        ),
    ),
    since=76,
)


def session_runtime(session_id: str) -> dict | None:
    """The session's hook and runtime observations (`SESSION_RUNTIME`), or None
    where none stand."""
    return SESSION_RUNTIME.read(session_file(session_id, RUNTIME_SUFFIX))


def hooks_behind(session_id: str) -> Path | None:
    """The root of the Leaf the session's hooks last ran (`record_hook_seen`), where it
    is another copy whose page protocol is earlier than this Leaf's, so those hooks
    can't read a page at this Leaf's; else None, as where no hook has recorded one, the
    copy's protocol can't be read, or it keeps `SESSION_RUNTIME` at another shape."""
    root = (session_runtime(session_id) or {}).get("root")
    if root is None or (copy := Path(root)) == state.PLUGIN_ROOT:
        return None
    try:
        behind = state.installed_protocol(copy) < state.kernel_protocol()
    except (OSError, ValueError, KeyError):
        return None
    return copy if behind else None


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
    job's does, still holds its pages, which a later Leaf must leave readable to its
    hooks (`hooks_behind`). Removes the runtime record altogether when `root` is
    absent. The caller holds `session_lock_path`."""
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


def last_wake(session_id: str) -> dict | None:
    return (session_runtime(session_id) or {}).get("last_wake")


def set_last_wake_locked(session_id: str, wake: dict | None) -> None:
    """Record `wake` as the session's last, or None where it failed. The caller holds
    `session_lock_path`."""
    record = {**(session_runtime(session_id) or {}), "last_wake": wake}
    if wake is None:
        del record["last_wake"]
    SESSION_RUNTIME.write(session_file(session_id, RUNTIME_SUFFIX), record)


def unanswered_wake(claim: dict, live: dict | None) -> str | None:
    """When the session holding `claim` was last woken, where no turn of Leaf's has
    opened since and its harness's record (`Harness.live_turn`) says that it has gone
    idle again. Until then the wake may still be on its way, however long that takes."""
    wake = last_wake(claim["id"])
    if not wake or not live or live["state"] != "idle":
        return None
    at, opened = datetime.fromisoformat(wake["at"]), claim["turn_opened"]
    if opened and datetime.fromisoformat(opened) > at:
        return None
    return wake["at"] if datetime.fromisoformat(live["since"]) > at else None


def input_wakes(session_id: str, page: str, newest: str) -> int:
    """How often a watch or a nudge has woken the session for input of `page` whose
    newest event is `newest`. Newer input starts a count of its own."""
    woken = ((session_runtime(session_id) or {}).get("woken") or {}).get(page)
    return woken["wakes"] if woken and woken["newest"] == newest else 0


def count_input_wake(session_id: str, page: str, newest: str) -> None:
    """Count a wake for that input, as a watch (`session.MAX_INPUT_WAKES`) or a nudge
    (`wake.wake_page`) gives it."""
    counted = {"newest": newest, "wakes": input_wakes(session_id, page, newest) + 1}
    _update_runtime(
        session_id,
        lambda cur: {**cur, "woken": {**cur.get("woken", {}), page: counted}},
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
) -> bool:
    """Note that the session's turn `turn`, which opened at `opened`, was pointed
    at each page's input through the log position `pages` gives it, unless that turn
    has since ended or opened again (`session_record`), and return whether it was noted.
    A session lock still held at `deadline` leaves the note unwritten, since a hook that
    waited on it could outlive its timeout and lose the pointer itself."""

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

    return _update_runtime(session_id, add_pages, deadline=deadline)


def note_dialog(session_id: str, shown: bool) -> None:
    """Record whether a dialog in the session's own terminal holds its turn now, for a
    harness whose watcher asks (`codex_dialog.py`). An unchanged answer costs a single
    read and takes no lock."""
    if shown == bool((session_runtime(session_id) or {}).get("dialog")):
        return

    def change(cur: dict) -> dict:
        rest = {key: value for key, value in cur.items() if key != "dialog"}
        return {**rest, "dialog": now_iso()} if shown else rest

    _update_runtime(session_id, change)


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


def new_session(session_id: str, owner: dict) -> dict:
    return {
        "id": session_id,
        "generation": secrets.token_hex(16),
        "ended": None,
        "turn": None,
        "turn_opened": None,
        "turn_closed": None,
        "began": now_iso(),
        "revision": 0,
        "provider": False,
        "owner": owner,
    }


def ensure_session(session_id: str, owner: dict) -> dict:
    """Claim into the active generation, or create a new generation after ending.

    A desktop Codex chat keeps its validated transcript when a new generation
    takes over. The new generation starts a new turn.
    """
    with flocked(session_lock_path(session_id)):
        record = session_record(session_id)
        if session_live(record):
            if record["owner"] == owner:
                return record
            if not record["owner"]:
                return write_session({**record, "owner": owner})
        next_record = new_session(session_id, owner)
        if owner.get("chat") and record and "transcript_path" in record:
            next_record["transcript_path"] = record["transcript_path"]
        opened = now_iso()
        next_record.update(turn=secrets.token_hex(8), turn_opened=opened)
        return write_session(next_record)


def carry_on_session(over: dict, session_id: str, owner: dict) -> None:
    """Begin the session `session_id`, under `owner` and with no turn open, for the
    conversation of `over`'s lifecycle, which was moved there. A record it has stands."""
    with flocked(session_lock_path(session_id)):
        if session_record(session_id) is None:
            begun = new_session(session_id, owner)
            write_session(
                {**begun, "provider": over["provider"], "turn_closed": now_iso()}
            )


def take_up_session(over: dict, owner: dict) -> None:
    """Take up again, under `owner`, the generation of `over`, a lifecycle whose
    session has ended, unless the record has moved since it was read, as where the
    resumed session's prompt came first.

    The generation's claims count again, so the session holds its pages before it
    has a turn. The record names no turn and `began` moves, so what the session had
    started before it ended stays put down (`activity.start_holds`)."""
    with flocked(session_lock_path(over["id"])):
        if session_record(over["id"]) == over:
            write_session(
                {
                    **over,
                    "owner": owner,
                    "ended": None,
                    "turn": None,
                    "turn_closed": now_iso(),
                    "began": now_iso(),
                }
            )


def renew_turn(record: dict) -> dict:
    """Renew the open turn of `record`, a trusted prompt or tool observation, under
    the caller's session lock: `turn_opened` dates its last renewal."""
    return write_session({**record, "turn_opened": now_iso()})


def step_turn(record: dict) -> dict:
    """Renew the open turn of `record` at one of its tool steps, under the caller's
    session lock. The pages a hook pointed the turn at stay pointed at
    (`pointed_pages`), which a prompt that opens the turn again gives up."""
    renewed = renew_turn(record)
    runtime = session_runtime(record["id"]) or {}
    pointed = runtime.get("pointed")
    if (
        pointed is not None
        and pointed["turn"] == record["turn"]
        and pointed["opened"] == record["turn_opened"]
    ):
        SESSION_RUNTIME.write(
            session_file(record["id"], RUNTIME_SUFFIX),
            {**runtime, "pointed": {**pointed, "opened": renewed["turn_opened"]}},
        )
    return renewed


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
    its own timestamp so reading old evidence does not renew its lifetime."""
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
            "provider": provider,
        }
    else:
        if turn_id is not None and turn_id != record["turn"]:
            return None
        record = {**record, "turn_closed": at}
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
    """Close the session's turn. `ended_at` is when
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
                and (turn_closed(record) or _opened_since(record, ended_at))
            )
        ):
            return False
        return advance_turn(session_id, turn_id, running=False) is not None


def _opened_since(record: dict, at: float) -> bool:
    """Whether the record's latest turn opened or was last renewed after `at`, in POSIX
    seconds."""
    opened = record["turn_opened"]
    return opened is not None and datetime.fromisoformat(opened).timestamp() > at


def acting_turn(session: str | None) -> str | None:
    """The turn a write of `session` acts in: its live record's, on any page,
    whether or not the session holds it yet; None where Leaf keeps no live record
    of the session. A command acts in the session's turn whoever ran it, a subagent
    the session spawned included."""
    record = session_record(session) if session else None
    return record["turn"] if session_live(record) else None


def end_session(session_id: str) -> None:
    """End one generation with no page discovery or page-lock acquisition.

    Claims referencing it become inactive by this one atomic write, until a resume
    takes the generation up again (`take_up_session`). A later synchronous prompt or
    claim creates a new generation and cannot revive them,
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


def _has_newer_lifecycle(session_id: str) -> bool:
    return any(
        (since := record_since(other.name)) is not None and since > SESSION.since
        for other in SESSION.others(session_file(session_id, SESSION_SUFFIX))
    )


def retire_if_unchanged(session_id: str, expected: dict) -> None:
    """Retire `session_id` under its lock when its lifecycle still equals
    `expected` and no newer `SESSION` shape stands.

    Opens the lock without creating it so a concurrent `end_session` that just
    removed the session leaves no recreated lock behind. Whole-record equality
    catches a concurrent `ensure_session` or `prompt_turn` on the same owner
    because every write increments `revision`."""
    try:
        with flocked_descriptor(session_lock_path(session_id), os.O_RDWR):
            if session_record(session_id) == expected and not _has_newer_lifecycle(
                session_id
            ):
                _retire(session_id)
    except FileNotFoundError:
        return


def _retire(session_id: str) -> None:
    """Remove what an ended session no longer needs, under its lock.

    While a claim names the session, its lifecycle, lock, and other files stay
    so the page can still show the session's turn from the lifecycle; its
    runtime record is removed because nothing reads an ended generation's `root`
    before a later hook rewrites it (`end_harness_instance` keeps `root` for a
    suspended live instance). Once no claim names the session, every unlocked
    file goes, whichever Leaf wrote it: a session's files serve only that
    session, so its end retires its records of every shape. A wait lease stays
    while its watch is still running: a lease taker checks the name it locked
    (`leases.take_lease`), so none starts on a file removed under it, and a
    taker of the session lock held here does the same (`flocked`). A failed
    takeover that restores a claim naming the session after this finds it ended
    either way. Directories are their owner's to retire."""
    if held_claims(session_id):
        SESSION_RUNTIME.remove(session_file(session_id, RUNTIME_SUFFIX))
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


def end_harness_instance(session_id: str, *, ended_at: float | None = None) -> None:
    """End a process-backed session, or suspend an instance its owner outlives.

    Desktop unloads an idle Codex instance while its chat remains available to
    resume or receive queued input. A Claude Code background job's daemon retires the
    job's worker between sittings and resumes the job on its next prompt, and the
    Claude desktop app stops a session's process to update and resumes it when the
    user opens the session. Each owner but a pid outlives such an instance, so its
    claims keep their generation while that owner lives (`harness.owner_lives`);
    the instance's end closes only turn and hook observations.

    An embedded host, such as leaf.page's container, closes its own turns, so an
    instance's end changes nothing there. App Server ends the idle thread's instance
    about when the host resumes the thread for its next input, and that end can reach
    here after the next turn has opened.

    `ended_at` is when the harness ended the instance, in POSIX seconds, for an end that
    reaches here later: where the session has had a turn since, the user has resumed it,
    and the end changes nothing.
    """
    if not session_id or not _session_paths(session_id):
        return
    with flocked(session_lock_path(session_id)):
        record = session_record(session_id)
        if record and "app_server" in record["owner"]:
            return
        if record and ended_at is not None and _opened_since(record, ended_at):
            return
        if record and record["owner"] and "pid" not in record["owner"]:
            if not turn_closed(record):
                advance_turn(session_id, record["turn"], running=False)
            _retire_runtime_locked(session_id)
            return
        _end_session(session_id)
