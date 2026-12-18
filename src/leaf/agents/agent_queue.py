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
passages. A line another part of Leaf queues can also wake an idle session (`queue`'s
`wake`, `waking`), as a renewal Leaf held back does (`vendoring.follow_copy`), since it
tells the agent of work it now owes: through `session.watch_between_turns` or
`wake.wake_queued` (`session-lifetime.md`, "The hook"). On harnesses with neither, such
as Codex, the line waits for the next prompt or tool-boundary hook.

What a command the agent runs notes beside a result reaches it here too, a line per
note naming the command (`tell`), rather than in the `findings` of the JSON the
command prints. The user chose this so that the agent hears every note: an agent
often pipes a command's output through a projection or a cut, such as `jq .id` or
`head -c`, which keeps the result and drops what follows it, and the hook's lines
arrive past any pipe. A failing command's notes stay with its answer, since they say
why it failed (`findings.with_held`), and so do the notes of a command run outside a
session whose hooks print the queue. A subagent's command shares its session's queue, so
on Claude Code, where a subagent's tool boundary carries nothing, its notes reach
the main thread at its next step.

The turn-end check queues each page's lines under the same locks as that page's
write (`queue_locked`), so a later page's failure loses no earlier page's lines. The
next prompt or tool-boundary hook adds the lines to the agent's context
(`hook_transport.carry_turn`), so the agent knows what Leaf wrote and found without
spending a turn on them. A line that wakes the session is the wake's own words
(`session.watch_between_turns`, `wake.wake_queued`).

A line leaves the queue as soon as a hook prints it or a wake takes it (`heard`),
without waiting for confirmation from the harness. On Claude Code, if Escape cancels a
prompt while prompt hooks run, or if a module reload discards the hook's output, those
lines are lost. Any change Leaf wrote to the page stays there, such as a question on On
Me, while the agent receives no second notice. For lines reporting something Leaf did
not write, background forks record their outcomes in the page's diagnostics
(`observations.jsonl`), the next prompt reports remaining server and page-readiness
errors again (`reconnect.serve_again`, `hook_transport.read_plans`), and command notes
(`tell`) have no second copy.

The maintainer chose to keep this queue best-effort rather than add in-flight receipt
state across hooks. Transcript confirmation (like `delivery.confirm_entered`) adds
offset tracking and risks a repeat loop if a truncated transcript entry never matches.
Confirming on a later hook of the same turn avoids transcript reads, but duplicates
lines when Escape stops a turn before any tool call and can falsely confirm a dropped
prompt that shares an open turn's `prompt_id`.
"""

from leaf.base.claims import held_claims
from leaf.base.findings import Finding
from leaf.base.harness import session_harness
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
        "`sessions/<digest>.agent_queue` (`state.session_file`), each saying "
        "whether it wakes the session while it is idle (`wake`).",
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
    """Queue `lines` for the session's next step (`queued`). Pass `wake=True` for lines
    that report owed work (`waking`); a caller that wants an unwatched idle session
    nudged immediately follows up with `wake.wake_queued`."""
    if lines:
        with flocked(session_lock_path(session_id)):
            queue_locked(session_id, lines, wake=wake)


def tell(command: str, record: dict, found: list[Finding]) -> bool:
    """Queue what `command`, run in this session, noted beside its `record`, a line
    per note naming the command and the record's id where it has one, and say
    whether it did. It does where the session's hooks will print the queue at the
    agent's next step: the harness has run a Leaf hook in this instance
    (`Harness.turn_takes_input`) and the session holds a page, without which its
    tool hooks return at once (`hooks.main`'s `--if-claimed`)."""
    harness = session_harness()
    if (
        harness is None
        or not harness.turn_takes_input()
        or not held_claims(harness.session)
    ):
        return False
    what = f"`leaf {command}`" + (f" ({record['id']})" if "id" in record else "")
    queue(harness.session, [f"Leaf's note on {what}: {note}" for note in found])
    return True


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
    """The queued lines that report owed work (`queue`'s `wake`), emitted while the
    session is idle by `session.watch_between_turns` or `wake.wake_queued`."""
    return [held["line"] for held in _held(session_id) if held["wake"]]


def heard(session_id: str, lines: list[str]) -> None:
    """Take `lines`, which a hook or a wake handed the agent, off the queue, each once; lines
    queued since stay for the next step."""
    if not lines:
        return
    with flocked(session_lock_path(session_id)):
        heard_locked(session_id, lines)


def heard_locked(session_id: str, lines: list[str]) -> None:
    """`heard`, for a caller already holding the session's lock."""
    path = session_file(session_id, QUEUED.kind)
    held = QUEUED.read(path) or {"lines": []}
    rest = list(held["lines"])
    for line in lines:
        at = next((i for i, entry in enumerate(rest) if entry["line"] == line), None)
        if at is not None:
            del rest[at]
    if rest:
        QUEUED.write(path, {"lines": rest})
    else:
        QUEUED.remove(path)
