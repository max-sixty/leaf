"""Lines Leaf queues for a session's agent to read at its next step (`QUEUED`). The next
prompt or tool-boundary hook prints them into the agent's context
(`hook_transport.carry_turn`).

The maintainer asked that the agent hear what each model call Leaf runs for its session
did. That reaches it here: what the turn-end check wrote, fixed, repaired or left to it,
and the summary fork's summaries. Each line gives the record's id or the words that
changed, so the agent can keep, withdraw or replace the record as it would its own. The
progress message a line fork writes (`forks.py`) reaches it in the thread's next
delivery instead.

Those lines never wake the agent, even where they leave it work. The maintainer decided
that upkeep of the page should wait for the agent's next step rather than spend one of
the user's turns. The page can then still be stale when the user comes back and reads
it, a gap that the turn-end check's repair fork closes for stale passages.

A line queued by `wake.queue_waking`, such as one saying that Leaf held back a page
renewal (`vendoring.follow_copy`), does wake an idle session. `session-lifetime.md`,
"The hook", says how. A harness Leaf can't wake this way, such as Codex, prints the line
at its next hook.

A command the agent runs also queues its notes here (`tell`) rather than printing them
in the `findings` of its JSON. The maintainer chose this because agents often pipe a
command's output through `jq .id` or `head -c`, which drops what follows the result. The
notes stay in the output when the command fails, since they say why
(`findings.with_held`), and when no hook will print the queue. A subagent's command
shares the session's queue, so on Claude Code its notes reach the main thread.

A line leaves the queue once a hook prints it or a wake takes it (`heard`), without
confirmation that the agent read it. In Claude Code, lines are lost when Escape cancels
a prompt while its hooks run, or when a module reload discards a hook's output. What a
lost line reported still stands on the page or in its diagnostics
(`observations.jsonl`), and the next prompt reports server and page errors again
(`reconnect.serve_again`, `hook_transport.read_plans`), but a command's note has no
second copy. The maintainer chose this over tracking which lines arrived. Reading the
transcript to confirm them could repeat a line forever where an entry is truncated, and
confirming at a later hook repeats lines after an Escape and can count a dropped prompt
as read.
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


def queue(session_id: str, lines: list[str]) -> None:
    """Queue `lines` for the session's next step. To wake an idle session for them too,
    call `wake.queue_waking`."""
    if lines:
        with flocked(session_lock_path(session_id)):
            queue_locked(session_id, lines)


def tell(command: str, record: dict, found: list[Finding]) -> bool:
    """Queue what `command`, run in this session, noted beside its `record`, one line
    per note naming the command and the record's id, and say whether it did. It queues
    only where the session's hooks will print the queue: the harness has run a Leaf
    hook in this instance (`Harness.turn_takes_input`), and the session holds a page,
    without which its tool hooks return at once (`hooks.main`'s `--if-claimed`)."""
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
    """`queue`, for a caller already holding the session's lock. `wake=True` marks the
    lines as ones that wake the session (`waking`) and wakes nothing itself, which
    `wake.queue_waking` does. The turn-end check queues a page's lines under the locks
    of that page's write, so a later page's failure loses none of them."""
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
    """The queued lines that wake an idle session (`wake.queue_waking`), which
    `session.watch_between_turns` or `wake.wake_queued` hands it."""
    return [held["line"] for held in _held(session_id) if held["wake"]]


def heard(session_id: str, lines: list[str]) -> None:
    """Take `lines`, which a hook or a wake handed the agent, off the queue, each
    removing one matching line. Lines queued since stay for the next step."""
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
