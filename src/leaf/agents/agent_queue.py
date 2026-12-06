"""The lines Leaf queues for an agent's next step (`QUEUED`): how what the calls Leaf
runs for a session did reaches the agent, and how a line from elsewhere in Leaf does
when the agent owes work for it.

The user asked that the agent hear what every call Leaf runs did, at its next step and
as its own record, which it keeps, withdraws or replaces as it would one it wrote:
what the turn-end check wrote, fixed, repaired and left to the agent, and the summary
fork's summaries, reach it as lines queued here, each with the record's id or the
words it changed, and the line fork's line in its thread's next delivery. None of them
wakes the agent, even where it leaves the agent work: the user chose that Leaf's
upkeep of the page wait for the agent's next step rather than spend a turn of the
agent they are working with. The turn that ends a stretch of work is the one most
likely to leave a page stale, and its next step may be the user's return, by when they
have read the page; the turn-end check's repair fork closes part of that gap for stale
passages. A line another part of Leaf queues may still wake an idle session (`queue`'s
`wake`, `waking`), as a renewal Leaf held back does (`vendoring.follow_copy`), since it
tells the agent of work it now owes.

The turn-end check queues each page's lines under the same locks as that page's
write (`queue_locked`), so a later page's failure loses no earlier page's lines; the
summary fork and vendoring queue theirs outside any page's write (`queue`). The next
prompt or tool-boundary hook adds the lines to the agent's context
(`hook_transport.carry_turn`), so the agent knows what Leaf wrote and found without
spending a turn on them. A line
leaves the queue once a hook has printed it (`heard`), so a prompt that Escape drops
loses its lines: what Leaf wrote stays on the page, as a question stays On Me and
`leaf page state` lists it, but the agent isn't told. Confirming the lines from the
transcript, as `delivery.confirm_entered` does for input, would close that gap.
"""

from leaf.base.sessions import session_lock_path
from leaf.base.state import (
    STRING,
    Record,
    described,
    flocked,
    object_schema,
    session_file,
)

QUEUED = Record(
    "agent_queue",
    described(
        "The lines Leaf queued for a session's next step, in the state home's "
        "`sessions/<digest>.agent_queue` (`state.session_file`): one for each record "
        "the turn-end check wrote, each finding it passes on and each repair "
        "(`turn_end_check`), one for each summary a summary fork wrote or left to "
        "the agent (`summary_fork`), and one for a renewal Leaf held back "
        "(`vendoring.follow_copy`). Each says whether it wakes the session while it "
        "is idle, until a hook has printed the line (`wake`), which only the "
        "renewal's does.",
        object_schema(
            {
                "lines": {
                    "type": "array",
                    "items": object_schema(
                        {"line": STRING, "wake": {"type": "boolean"}},
                    ),
                }
            }
        ),
    ),
    since=74,
)


def queue(session_id: str, lines: list[str], *, wake: bool = False) -> None:
    """Queue `lines` for the session's next step (`queued`), lines that wake an idle
    session where they tell it of work it now owes (`wake`, `waking`)."""
    if lines:
        with flocked(session_lock_path(session_id)):
            queue_locked(session_id, lines, wake=wake)


def queue_locked(session_id: str, lines: list[str], *, wake: bool = False) -> None:
    """`queue`, for a caller already holding the session's lock."""
    if lines:
        path = session_file(session_id, QUEUED.kind)
        held = QUEUED.read(path) or {"lines": []}
        added = [{"line": line, "wake": wake} for line in lines]
        QUEUED.write(path, {"lines": [*held["lines"], *added]})


def _held(session_id: str) -> list[dict]:
    held = QUEUED.read(session_file(session_id, QUEUED.kind))
    return held["lines"] if held else []


def queued(session_id: str) -> list[str]:
    """The lines queued for the session's next step (`QUEUED`)."""
    return [held["line"] for held in _held(session_id)]


def waking(session_id: str) -> list[str]:
    """The queued lines that tell the session of work it now owes, which wake it
    while it is idle (`queue`'s `wake`)."""
    return [held["line"] for held in _held(session_id) if held["wake"]]


def heard(session_id: str, lines: list[str]) -> None:
    """Take `lines`, which a hook handed the agent, off the queue, each once; lines
    queued since stay for the next step."""
    if not lines:
        return
    path = session_file(session_id, QUEUED.kind)
    with flocked(session_lock_path(session_id)):
        held = QUEUED.read(path) or {"lines": []}
        rest = list(held["lines"])
        for line in lines:
            at = next(
                (i for i, entry in enumerate(rest) if entry["line"] == line), None
            )
            if at is not None:
                del rest[at]
        if rest:
            QUEUED.write(path, {"lines": rest})
        else:
            QUEUED.remove(path)
