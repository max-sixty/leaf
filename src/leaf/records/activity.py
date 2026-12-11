"""Where the agent's work stands, projected from durable evidence and the live claim.

The log says what is owed (`obligations`, `workflows`, `todos`). This module adds what
only the claim, the turn and the harness can say, and is the one producer of `running`
and `stalled` (`standing`): for each update's delivery, each update's record and each
to-do, and for the page.

The evidence, each dated by when it was written: the agent's newest `status`
event, which hands over saved source (`declaration`); a start is a lease on the
item it names (`todos`); the claim proves who holds the page and when its turn opened
and closed; a pickup proves a delivery; the harness's own record says what its
session is doing.

The page's reading is the agent's side of all of it, in the same words: `running`
while its turn is at work (including while waiting on the user in its own window,
`terminal`), `stalled` when what it had in hand has stopped or gone quiet or when
nothing takes input and an owed update is stranded, which it says in that update's own
reason; `waiting` while it owes something nobody is on, `done` when it owes nothing. Its
`next_actor` is whose move changes that: the user's for a dialog in the terminal and
for an update only a nudge will move. `presence` says whether anyone is there to take
input: `here`, `away` between turns, or `gone` when no session holds the page. Every
reader, browser chrome, hooks and agent-facing state, takes this one answer.
"""

from collections import Counter
from collections.abc import Callable
from datetime import datetime, timedelta
from pathlib import Path
from typing import NamedTuple

from leaf.base.sessions import turn_closed, turn_open
from leaf.base.standing import STRANDED, strength
from leaf.log.obligations import response_address
from leaf.records.todos import TodoReading, last_start

WORKING_GRACE = timedelta(minutes=15)
PICKUP_GRACE = timedelta(minutes=2)
# The step that waits on the user in the agent's own window, a dialog whose kind,
# approval or question, the harness does not say (the served state's `WorkKind`).
AWAITING_USER = "awaiting_user"
# The step a Working status shows while the claimant's session works on after its
# turn ended (`Turn.busy`).
BACKGROUND_DETAIL = "in the background"


def undeclared() -> dict:
    """The status of a page whose agent has written no `status` declaration yet."""
    return {}


def declaration(events: list) -> dict:
    """The agent's latest `status` declaration in `events`, or `undeclared` before
    the first (`status` hands over saved source and puts down earlier starts)."""
    for event in reversed(events):
        if event["kind"] == "status":
            return {"ts": event["ts"]}
    return undeclared()


def _moment(value: str | None) -> datetime | None:
    # Every stamp read here is Leaf's own `now_iso`, or None where nothing was stamped.
    return datetime.fromisoformat(value) if value else None


def _quiet(ts: str | None, now: datetime, grace: timedelta) -> bool:
    written = _moment(ts)
    return bool(written and now - written >= grace)


def _dropped(ts: str | None, ended: datetime | None) -> bool:
    """Whether a claim was written before the turn whose ending was seen: that turn
    no longer stands behind it."""
    written = _moment(ts)
    return bool(written and ended and written <= ended)


def _answer_bindings(workflows: list[dict], present: dict) -> dict[str, dict]:
    """Take each workflow's `receipt_refs` off it, and return, by input, the `ref`
    recorded under the page's current claim (`workflows`, `receipt_refs`) where there
    is one.

    A reference authorizes only the claim its delivery was captured under, and
    `post_reply` refuses it once another session claims the page, so a ref
    captured under an earlier owner is withheld. The update is then deliverable to
    the new owner again (`delivery.deliverable`), whose receipt records its ref."""
    bindings = {}
    for item in workflows:
        usable = item.pop("receipt_refs", {}).get(present.get("claim_session"))
        bindings[item["input"]] = {"ref": usable} if usable is not None else {}
    return bindings


def answer_command(answer: dict, page_dir: Path) -> str:
    """The one operation that settles an owed update on the page at `page_dir`, as
    every refusal and reminder naming an owed update says it."""
    if answer["kind"] == "reply":
        return reply_command(answer, page_dir)
    return f"`leaf task status {page_dir} {answer['action']} done`"


def reply_command(answer: dict, page_dir: Path) -> str:
    """The `leaf thread reply` that answers a reply `answer`.

    It names the exact `ref` its update's receipt recorded where the page's owner can
    still use it (`_answer_bindings`). An update the owner holds no ref for, as one
    the page has not received or one another session received before the page
    changed hands, is deliverable (`delivery.deliverable`). Minting a ref here would
    deliver the page's whole pending batch and mark its other input Delivered
    unseen, so the command names the `leaf wait` that delivers it, after the claim
    its receipt needs where this command's session does not hold the page
    (`service.may_receive`)."""
    if "ref" in answer:
        return f"`leaf thread reply {answer['ref']}`"
    from leaf.base.harness import session_harness
    from leaf.base.service import may_receive, page_claim

    harness = session_harness()
    claim = (
        ""
        if may_receive(
            page_dir, page_claim(page_dir), harness.session if harness else None
        )
        else f" (`leaf page claim {page_dir}` first, since this session does "
        "not hold the page)"
    )
    return (
        "`leaf thread reply <answer.ref>` with the `answer.ref` that "
        f"`leaf wait {page_dir}` delivers for {answer['responds']}{claim}"
    )


def unanswered(obligations: list[dict], page_dir: Path, of: str = "") -> str:
    """Say how many user updates on the page at `page_dir` have no answer and name
    what answers each. `of` narrows which updates these are, such as the
    acknowledged ones."""
    commands = "; ".join(
        answer_command(item["answer"], page_dir) for item in obligations
    )
    updates = f"user update{'s' if len(obligations) != 1 else ''}"
    return (
        f"{len(obligations)} {of + ' ' if of else ''}{updates} with no answer "
        f"({commands})"
    )


def acknowledged_obligations(state: dict) -> list[dict]:
    """The owed answers whose updates the page cursor has passed. A delivery brings
    one back only to an owner holding no usable ref for it (`delivery.unreferenced`)."""
    return [
        obligation
        for obligation in state["activity"]["obligations"]
        if obligation["seq"] <= state["cursor"]
    ]


def blocking_obligations(state: dict) -> list[dict]:
    """The owed answers that keep the agent from idling the page, and from which
    the Stop hook takes the ones that hold its turn (`turn_obligations`).

    `leaf page close` refuses over exactly these: the acknowledged updates nothing
    else is set to answer. An update the adapter queued is answered by the later turn
    the queue opens, where the turn's `leaf delivery read` (or `leaf delivery ack`) of
    the queued pointer records it `opened` (`codex.confirm_codex_pointer`) and it
    blocks from then on."""
    return [
        obligation
        for obligation in acknowledged_obligations(state)
        if not obligation["queued"]
    ]


def start_holds(
    start: dict, present: dict, *, ended: datetime | None, own_turn: bool = True
) -> bool:
    """Whether `start`, one the claimant's session wrote, still holds what it took in
    hand: while its own turn runs (`_own_turn_holds`), and after that while the
    session's work carries it on (`_work_carries`). The page reads an update in hand,
    and no reminder names it, for exactly as long as this holds (`_start_age`,
    `in_hand`).

    Without `own_turn`, a start of the running turn holds nothing: the Stop hook
    passes that where the harness says no work runs on past the turn
    (`turn_obligations`)."""
    if _own_turn_holds(start, present, ended):
        return own_turn
    return _work_carries(start, present, ended)


def _own_turn_holds(start: dict, present: dict, ended: datetime | None) -> bool:
    """Whether `start` is from the claimant's current turn, or names no turn because
    the session wrote it before it held the page, with no end of that turn seen
    before it was written (`ended`)."""
    return start.get("turn") in (None, present["turn"]) and not _dropped(
        start["ts"], ended
    )


def _work_carries(start: dict, present: dict, ended: datetime | None) -> bool:
    """Whether the session's work has gone on without a break since `start`, which
    its own turn no longer holds.

    The user decided that a session which starts a message and gives its work to a
    background agent is not reminded of it while that agent works, from whichever
    turn, and is reminded once the session's background work has ended with the
    message still owed. A command the session leaves running keeps a start the same
    way. That extends the user's decision rather than being one they made: the
    command carries on the start's turn as an agent does, and without it the agent
    is reminded of a message while the command answering it still runs. Leaf can't
    tell which agent or command works on which item, so any of them keeps every
    start written before it, and none outlives a break.

    Between turns the harness's record says whether the session works now
    (`Harness.live_turn`): Claude Code says `busy` while any agent the session
    started works in the background, whatever its kind, and `idle` with `command`
    while a command it left running, such as a test run, a build or a wait on CI,
    goes on. Only a turn starts work, so while no later turn has opened, that word
    now is the whole run since the start's turn. Its dates are no break: the record
    dates each status by its last change, and an agent that stops while its own
    commands run, or resumes when one of them reports, moves the date while the
    work goes on.

    Once a later turn opens, the record's `busy` may be that turn's own, so it
    speaks for the work before the turn only where it is dated at or before the
    start: the record keeps a status's date until the status changes, so the
    session has worked without a break since then, across every turn's close and
    opening, whatever Leaf saw of those turns (measured at Claude Code 2.1.345: one
    `busy` date across 14 turn ends while background agents ran). That covers a
    turn Escape ended, which runs no Stop. Work carried by a command alone changes
    the status at each turn's close and opening, so beyond that a start from an
    earlier turn holds only within the session's current run of work
    (`working_since`), which carries across a turn's close only where the harness
    says background work runs on past it (`sessions.advance_turn`). Without that
    mark, a fresh `busy` would hold the start through every later turn, the one a
    reminder of it opens included. A harness that says nothing as a turn closes
    ends the run at each close, so there a start lapses at the next turn's opening.
    The turn that the work's last report opens is still in the run: it reads the
    start in hand, and the reminder waits for that turn to close with the update
    still owed."""
    live = present.get("live_turn") or {}
    works = live.get("state") == "busy" or bool(live.get("command"))
    if start.get("turn") not in (None, present["turn"]):
        written = datetime.fromisoformat(start["ts"])
        since = _moment(live.get("since"))
        if works and since is not None and since <= written:
            return True
        began = _moment(present.get("working_since"))
        if began is None or began > written:
            return False
        if ended is None and turn_open(present):
            return True
    return works


def in_hand(obligation: dict, state: dict, *, own_turn: bool = True) -> bool:
    """Whether a start of the claimant's session holds this update now
    (`start_holds`, `tasks.take_in_hand`): one covering it (`workflows.handed_over`,
    `started_by`), written since its pickup, against `state["turn_ended"]`
    (`WorkState.turn.ended`), with `own_turn` as `start_holds` takes it.

    Read from the covering starts rather than the update's own standing, which follows
    the one input a start names: a thread's one reply answers every input it holds,
    so a start on an earlier input there covers the newest that carries the answer."""
    delivered = obligation["delivery_seq"] or obligation["seq"]
    ended = state["turn_ended"]
    return any(
        start["session"] == state["claim_session"]
        and start["seq"] >= delivered
        and start_holds(start, state, ended=ended, own_turn=own_turn)
        for start in obligation["started_by"]
    )


def update_progress_seq(obligation: dict) -> int:
    """The newest `start` seq covering `obligation`, or 0 before any start."""
    return max((start["seq"] for start in obligation["started_by"]), default=0)


def todo_progress_seq(todo: dict, progress_seqs: dict[str, int] | None = None) -> int:
    """The newest progress seq on `todo`: its newest `start`/`task_status`, else creation."""
    return max(
        todo["seq"],
        todo["start"]["seq"] if todo.get("start") else 0,
        (progress_seqs or {}).get(todo["id"], 0),
    )


def left_owed(state: dict, reminded: Callable[[str, int], bool]) -> list[dict]:
    """The owed answers the claimant's turn left as it closed, which a turn of
    their own reminds the agent of where a watch follows the turn
    (`hook_transport.stop_continues`, `session.watch_between_turns`) or where an
    unwatched harness wakes on turn close (`wake.wake_pending_page`): the blocking
    ones no start holds (`in_hand`), with a ref the owner can use, that no prompt
    has named since their newest progress (`reminded(input_id, since_seq)`).

    A prompt names them once per progress point, so an agent that ignores one is
    reminded once rather than after every turn, while a later `start` resets the
    reminder if that work stalls again. An update with no usable ref is input again,
    which wakes a turn as input does (`delivery.deliverable`)."""
    if not turn_closed(state):
        return []
    return [
        obligation
        for obligation in blocking_obligations(state)
        if "ref" in obligation["answer"]
        and not in_hand(obligation, state)
        and not reminded(obligation["input"], update_progress_seq(obligation))
    ]


def due_todos(
    state: dict, reminded: Callable[[str, int], bool] | None = None
) -> list[dict]:
    """Open to-dos that are ready or stalled (`waiting` or `stalled`: never started,
    or whose `start` lease lapsed to `stopped` or `quiet`), excluding `running`
    (including `terminal`), `later`, and `on_hold`.

    When `reminded` is given, leaves out to-dos already named to a prompt since their
    newest progress (`todo_progress_seq`)."""
    progress_seqs = state.get("todo_progress")
    return [
        todo
        for todo in state["activity"]["todos"]
        if todo["state"] in {"waiting", "stalled"}
        and (
            reminded is None
            or not reminded(todo["id"], todo_progress_seq(todo, progress_seqs))
        )
    ]


def turn_obligations(state: dict, *, own_turn_holds: bool = True) -> list[dict]:
    """The owed answers that hold the claimant's turn open, which its prompt names:
    the blocking ones no start holds (`in_hand`).

    A start is the agent's answer for now, shown beside the update, and work that
    outlasts the turn runs in background workers whose results wake a later turn
    (`references/conversation-loop.md`, "Long-running work"). So the turn that
    started the update may end over it, and later turns are not reminded of it while
    the harness reports the session's background work going on (`start_holds`). Once
    nothing holds it, the next turn answers the update or starts it again. Idling
    still refuses over a started update, since closing the page answers nothing.

    Stop passes `own_turn_holds=False` where the harness says no background work
    runs on past the turn (`Harness.background_runs` False), as on leaf.page or a
    `--print` run with none: no later turn would take the start up, so the turn is
    held for the answer, once, since a repeated Stop lets it end."""
    return [
        obligation
        for obligation in blocking_obligations(state)
        if not in_hand(obligation, state, own_turn=own_turn_holds)
    ]


class Turn(NamedTuple):
    """The claimant session's current turn, as the one reading every rule of the
    fold takes: whether it is running; when it was seen to end, where something saw
    that; until when a running turn is believed on its stamps alone; an observed
    step while it waits on the user in its own window, with when that wait began;
    and whether the harness's own record says the session works, in its open turn
    or, after the turn ended, in the background."""

    running: bool
    ended: datetime | None = None
    until: datetime | None = None
    step: str | None = None
    step_since: datetime | None = None
    busy: bool = False


def claimant_turn(present: dict, declared: str | None, now: datetime) -> Turn:
    """Whether the claimant's turn is running, from every piece of evidence,
    each dated by when it was written, the newest deciding.

    The claim's stamps are the spine: the prompt hook or an App Server client opens
    the turn, a prompt or delivery into an open turn renews its stamp, and the Stop
    hook or an App Server client closes it. Not every harness runs a hook on
    interruption, so an open stamp is believed only while something in that turn
    renewed it within the working grace: its last opening, or the agent's newest
    declaration (`declared`: a status or a start written during it). Past that
    nothing says whether it runs, which reads as not running without calling it
    ended.

    The harness's own record (`Harness.live_turn`) adds the two things no hook
    sees, each only when newer than what it contradicts: an `idle` newer than
    every renewal ends the open turn at that moment (an interrupt), and a
    `waiting` newer than the stamps is a dialog open now, a step shown whether or
    not the stamps say a turn is open. Its `busy` never says a turn runs, since
    the harness keeps it across turn endings while background work runs, so it
    keeps no delivery in a turn past the grace. It says the session works
    (`Turn.busy`): in the open turn, past the grace too, and after a turn the
    stamps closed, in the background for as long as the record keeps it. Whether a
    start stands past its turn reads the record too (`start_holds`). An `idle`
    with `command`, a command left running, ends the open turn as any `idle` does,
    and isn't `Turn.busy`: a dev server or a Monitor is such a command too, so the
    page would read working for as long as one ran while the agent waits on the
    user. The page reads working through a command only by a start it holds
    (`start_holds`)."""
    opened = _moment(present.get("turn_opened"))
    closed = _moment(present.get("turn_closed"))
    if present["session_alive"] is not True:
        return Turn(False, ended=closed)
    live = present.get("live_turn") or {}
    since = _moment(live.get("since"))
    stamped = max((moment for moment in (opened, closed) if moment), default=None)
    dialog = live.get("state") == "waiting" and since and since >= (stamped or since)
    step = AWAITING_USER if dialog else None
    step_since = since if dialog else None
    busy = live.get("state") == "busy"
    if not turn_open(present) or opened is None:
        return Turn(
            False,
            ended=closed,
            busy=busy and closed is not None,
            step=step,
            step_since=step_since,
        )
    if dialog:
        return Turn(True, step=step, step_since=step_since)
    renewals = [opened, _moment(declared)]
    renewed = max(moment for moment in renewals if moment and moment >= opened)
    if live.get("state") == "idle" and since and since >= renewed:
        return Turn(False, ended=since)
    until = renewed + WORKING_GRACE
    return Turn(now < until, until=until, busy=busy)


def declared_at(present: dict, events: list) -> str | None:
    """When the agent last declared anything about the page: its newest status, or
    the newest start in the log (`todos.last_start`)."""
    moments = [
        (parsed, moment)
        for moment in (present["status"].get("ts"), last_start(events))
        if (parsed := _moment(moment)) is not None
    ]
    return max(moments, key=lambda pair: pair[0])[1] if moments else None


def takes_input(present: dict, turn: Turn) -> bool:
    """Whether the claimant takes input now: its wait lease is held, or its turn
    runs under a harness whose hooks carry input into the turn. A wait that ends
    to deliver a comment has left the lease, and the turn it reaches, or the one
    it opens, takes the comment."""
    return present["listening"] or (turn.running and present["turn_takes_input"])


def nudge_due(present: dict, turn: Turn) -> bool:
    """Whether input arriving now is put in front of the claimant
    (`wake.wake_page`): nothing takes it, and its turn was seen to end.
    A turn Leaf only stopped believing in may still be running a long step, whose
    Stop hook refuses to end with the input unpicked."""
    return turn.ended is not None and not takes_input(present, turn)


def turn_runs(written: dict, present: dict, turn: Turn) -> bool:
    """Whether the turn that wrote `written`, a logged event naming its session and
    turn, still runs: while it is the claimant's current `turn` and no ending of it
    has been seen, or after one while the harness says the session still works in the
    background (`Turn.busy`). A turn nothing has renewed lately still runs, since a
    long step renews nothing, and a later one never runs for it. Unlike a start
    (`_start_age`), a step gets no quiet grace past its turn's end, and another
    session's step none at all."""
    session = written.get("session")
    if not session or session != present.get("claim_session"):
        return False
    if (
        written.get("turn") != present.get("turn")
        or present["session_alive"] is not True
    ):
        return False
    return turn.busy or turn.ended is None


def source_handed_over(present: dict, turn: Turn, saved: int) -> bool:
    """Whether the claimant has handed over a source saved at `saved`, in nanoseconds
    since the epoch: its turn is not running (closed, interrupted, quiet, dead, or no
    claimant), or it declared the page open (`present["status"]["ts"]`) in that save's
    millisecond or later, since the declaration keeps its time only to the millisecond.

    Both post-change tasks on a served page read this one decision: the served state
    surfaces a failing save's `source_error` to the browser once handed over
    (`served_state.service.LivePage`), and the server's render check waits for
    handover before reading (`handover_pass.HandoverPass`, which also waits `QUIET_S`
    to coalesce post-handover writes before starting Chrome)."""
    if not turn.running:
        return True
    declared = _moment(present["status"].get("ts"))
    return (
        declared is not None
        and round(declared.timestamp() * 1000) >= saved // 1_000_000
    )


def _start_age(
    start: dict, present: dict, now: datetime, turn: Turn
) -> tuple[bool, bool]:
    """How quiet a start is, and whether dropped: a start of the claimant's session
    that no longer holds what it took in hand (`start_holds`), or a start unheard for
    the working grace that no background work of the claimant's carries.

    Whether the agent works is the harness's to say, and what it works on the
    agent's: so a start stands while its turn runs, and past the turn's end only
    while the harness says the session has worked on since, in the background, as a
    coordinator's workers do. Without that word the page stops reading as working
    once the turn is seen to end, rather than holding the agent's last line under a
    grace in case a later turn takes it up. With it, the start stands however long
    that work runs (`_work_carries`), a start a worker wrote after the turn's end
    included: the work's word, not the line's age, says whether the work goes on,
    and a line aged out under it would remind the agent of work still running every
    time a report of that work opens a turn."""
    same_session = bool(
        start.get("session") and start["session"] == present.get("claim_session")
    )
    if not same_session:
        return _quiet(start["ts"], now, WORKING_GRACE), False
    in_turn = start.get("turn") in (None, present["turn"]) and turn.ended is None
    if not in_turn and _work_carries(start, present, turn.ended):
        return False, False
    held = _own_turn_holds(start, present, turn.ended)
    return (_quiet(start["ts"], now, WORKING_GRACE) if held else True), not held


def _stand_workflows(
    evidence: list[dict],
    present: dict,
    now: datetime,
    *,
    held: bool,
    turn: Turn,
    owed: set[str],
    on_it: frozenset[str],
) -> tuple[list[dict], dict[str, tuple[dict, bool, bool]], list[str]]:
    """Say where each workflow stands (`standing`) from its delivery evidence and the
    claimant's turn. Returned beside them: for each update a start holds, that start
    and how quiet and whether dropped it is, which the page reading below dates by;
    and when each update no harness has carried was sent, whose pickup grace is a
    moment the reading changes at.

    A start that stands is the agent at work. One gone quiet or dropped leaves the
    update `stalled`, `stopped` where it no longer holds what it took in hand
    (`start_holds`) and `quiet` where nothing says. Without a start, an update a turn
    took in waits while that turn runs; once it was seen to end with an answer still
    owed (`owed`, the records the agent owes) the update is `stopped`, and taken in by
    any other turn, `quiet`. One no harness has carried is `undelivered` past the
    pickup grace. One a harness gave up on stands `waiting` with reason `handed_back`
    on the user. A waiting update a progress message of the agent's came after
    (`on_it`, `work_state.lined`), as the line a line fork posts, is at work.
    Nobody holding the page has nothing in hand, so an unheld page's updates read from
    their delivery alone.

    One reply answers every input its record holds, so a start standing on one of
    them covers the rest: an input a turn took in is no more stopped than the work on
    its answer is, and waits, delivered, while that work runs."""
    result = []
    aging = {}
    sent = []
    left = []
    for raw in evidence:
        item = dict(raw)
        start = item.pop("start")
        pickup = item.pop("pickup")
        state, reason, seen = "waiting", None, pickup == "opened"
        handling = False
        if item.pop("handed_back"):
            state, reason, seen = "waiting", "handed_back", True
        elif start is not None and held:
            quiet, dropped = _start_age(start, present, now, turn)
            aging[item["id"]] = (start, quiet, dropped)
            item["ts"] = start["ts"]
            seen = True
            if quiet:
                state, reason = "stalled", "stopped" if dropped else "quiet"
            else:
                state = "running"
        else:
            if start is not None:
                item.update(detail=None, detail_seq=None, agent=None, session=None)
            if pickup == "opened":
                in_turn = (
                    item["delivery_session"] == present.get("claim_session")
                    and item["delivery_turn"] == present["turn"]
                )
                handling = in_turn and turn.running
                if not handling and item["obligation"] in owed:
                    state = "stalled"
                    reason = (
                        "stopped" if in_turn and turn.ended is not None else "quiet"
                    )
                    left.append(item)
            elif pickup is None:
                sent.append(item["ts"])
                if _quiet(item["ts"], now, PICKUP_GRACE):
                    state, reason = "stalled", "undelivered"
            if state == "waiting" and item["input"] in on_it:
                state = "running"
        item.update(
            state=state,
            reason=reason,
            seen=seen,
            # A start on a queued update is the agent taking it up ahead of the queue.
            queued=pickup == "queued" and not (start is not None and held),
            handling=handling,
        )
        result.append(item)
    covered = {
        item["obligation"]
        for item in result
        if item["state"] == "running" and item["id"] in aging
    }
    for item in left:
        if item["obligation"] in covered:
            item["state"], item["reason"] = "waiting", None
    return result, aging, sent


def _stand_todos(
    todos: list[dict],
    present: dict,
    now: datetime,
    *,
    held: bool,
    turn: Turn,
) -> tuple[list[dict], dict[str, tuple[dict, bool, bool]]]:
    """Say where each open to-do stands as an update a start holds does, and return
    beside them, for each to-do a start ran on, that start and how quiet and whether
    dropped it is. A to-do nothing has started keeps its durable state (`waiting`,
    `later`, or `on_hold`); one whose start went quiet or was dropped is `stalled` and
    keeps the line it last said. Nobody holding the page has nothing in hand, so an
    unheld page's to-dos keep their durable state with no start."""
    result = []
    aging = {}
    for raw in todos:
        todo = dict(raw)
        start = todo["start"]
        if start is not None and held:
            quiet, dropped = _start_age(start, present, now, turn)
            aging[todo["id"]] = (start, quiet, dropped)
            todo["state"], todo["reason"] = (
                ("stalled", "stopped" if dropped else "quiet")
                if quiet
                else ("running", None)
            )
        else:
            todo["start"] = None
        result.append(todo)
    return result, aging


def _stand_records(updates: list[dict], workflows: list[dict]) -> list[dict]:
    """Each update's record standing where the strongest workflow serving it does
    (`standing.strength`, then the newer input), which `workflow` names."""
    serving: dict[str, list[dict]] = {}
    for item in workflows:
        if item["obligation"] is not None:
            serving.setdefault(item["obligation"], []).append(item)
    records = []
    for record in updates:
        record = dict(record)
        if record["state"] != "done" and (held := serving.get(record["id"])):
            strongest = max(held, key=lambda item: (strength(item), item["seq"]))
            record.update(
                state=strongest["state"],
                reason=strongest["reason"],
                seen=strongest["seen"],
                workflow=strongest["id"],
            )
        records.append(record)
    return records


def canonical_activity(
    present: dict,
    interaction_evidence: list[dict],
    events: list,
    now_iso: str,
    *,
    todo_reading=None,
    updates: dict,
    on_it: frozenset[str] = frozenset(),
) -> dict:
    """Return the one current reading of agent activity for a page snapshot.

    `interaction_evidence` are the page's workflows and `updates` the records the
    user's updates publish (`workflows.handed_over`), and `events` the log they were
    read from, which holds the agent's open to-dos and the starts running on them
    (`todos.TodoReading`). Each comes back saying where it stands (`standing`):
    `workflows`, `records` for the updates, and `todos` for the open to-dos.

    `obligations` are the answers the agent owes: for each update record whose next
    actor is the agent, the workflow of the input it names, carrying the record's id as
    `obligation`, whether a harness queue holds it (`queued`) and, as `answer`, the
    operation that answers it (`obligations.response_address`) with what its workflow
    gives it: the markup a stamped version must hold, and its receipt's `ref`
    (`_answer_bindings`). `on_it` are the waiting turns a progress message of the
    agent's came after (`work_state.lined`).

    `counts` are the answers owed, each counted once: as `unseen` where no turn has
    taken its update in and nothing is at work on it, so one a line fork's line stands
    after counts as `running`, and otherwise by where its update stands.

    `detail_source` preserves the selected start's event and item identity when
    its authored words supply the status's detail. Harness observations and general
    status declarations have no exact input source. Consumers never recover one
    by matching the displayed words."""
    log = todo_reading or TodoReading(events)
    now = datetime.fromisoformat(now_iso)
    status = present["status"]
    declared = declared_at(present, events)
    turn = claimant_turn(present, declared, now)
    # What the harness observed the agent doing now: its own word that the turn waits
    # on the user in its window, or its word that the session is busy. Claude Code
    # says busy while a turn runs, outside its dialogs, whatever the agent has started
    # or still owes, and after a turn ends while work it left, such as a
    # coordinator's workers, still runs.
    observed = None
    if turn.step is not None:
        assert turn.step_since is not None
        observed = {"kind": turn.step, "detail": "", "ts": turn.step_since.isoformat()}
    elif turn.busy:
        observed = (
            {"kind": "working", "detail": "", "ts": present["turn_opened"]}
            if turn.ended is None
            else {
                "kind": "working",
                "detail": BACKGROUND_DETAIL,
                "ts": turn.ended.isoformat(),
            }
        )
    owing = {
        record["source"]["id"]: record
        for record in updates["all"]
        if record["next_actor"] == "agent"
    }
    owed = {record["id"] for record in owing.values()}
    status_dropped = _dropped(status.get("ts"), turn.ended)
    # A page that no session claims and no wait watches, as when Leaf runs from
    # a bare shell, stays held only while an active start is fresh.
    unclaimed_work = max(
        (
            start["ts"]
            for start in (
                *(
                    item["start"]
                    for item in interaction_evidence
                    if item["start"] is not None
                ),
                *(todo["start"] for todo in log.owed if todo["start"] is not None),
            )
        ),
        key=datetime.fromisoformat,
        default=None,
    )
    unheld = present["session_alive"] is False or (
        present["session_alive"] is None
        and not present["listening"]
        and (unclaimed_work is None or _quiet(unclaimed_work, now, WORKING_GRACE))
    )
    held = not unheld
    workflows, aging, sent = _stand_workflows(
        interaction_evidence,
        present,
        now,
        held=held,
        turn=turn,
        owed=owed,
        on_it=on_it,
    )
    todos, todo_aging = _stand_todos(log.owed, present, now, held=held, turn=turn)
    bindings = _answer_bindings(workflows, present)

    def owed_answer(item: dict) -> dict:
        return {
            **response_address(owing[item["input"]]),
            **bindings[item["input"]],
        }

    # The items in hand: each update a start holds, unless a harness failed it, and
    # each to-do a start runs on, each beside how quiet and whether dropped that start
    # is. Their newest start is the line the page's status shows.
    in_hand: list[tuple[dict, tuple[bool, bool]]] = [
        (aging[item["id"]][0], aging[item["id"]][1:])
        for item in workflows
        if item["id"] in aging
    ] + [(start, (quiet, dropped)) for start, quiet, dropped in todo_aging.values()]

    # A dialog in the agent's own window holds whatever its turn has in hand: the
    # user's answer there is the move that frees it, while the turn stays `running`.
    terminal = bool(observed and observed["kind"] == AWAITING_USER)
    if terminal:
        for item in (*workflows, *todos):
            start = (aging.get(item["id"]) or todo_aging.get(item["id"]) or (None,))[0]
            if (
                item["state"] == "running"
                and start is not None
                and start.get("session") == present.get("claim_session")
                and start.get("turn") == present["turn"]
            ):
                item["reason"] = "terminal"

    # Every moment at which some belief above lapses, each as a moment and the
    # grace that runs from it. Consumers decide nothing locally and ask this fold
    # for the next complete reading when it arrives. A live harness's word moves
    # without a deadline, and the presence token carries it.
    lapses = [
        (_moment(status.get("ts")), WORKING_GRACE),
        (_moment(declared), WORKING_GRACE),
        (turn.until, timedelta()),
        *((_moment(ts), PICKUP_GRACE) for ts in sent),
        *((_moment(start["ts"]), WORKING_GRACE) for start, _age in in_hand),
    ]
    deadlines = [
        moment + grace for moment, grace in lapses if moment and moment + grace > now
    ]

    # Page activity counts the updates the agent owes, one per record. A receipt
    # reports delivery for every update the user handed over, but an update that owes
    # nothing, an input a newer one in its thread answers through, and a failed
    # answer the user must resend are no work the status may promise the agent
    # picks up.
    obligations = [item for item in workflows if item["input"] in owing]
    in_hand_now = [(start, age) for start, age in in_hand if not age[0]]
    # The updates the claimant's running turn took in and has not started.
    handling = [item for item in obligations if item["handling"]]
    # Owed updates that stalled with the agent to act: left by a turn seen to end
    # or be interrupted before answering, or still unpicked past the pickup grace.
    # With nothing taking input, these are what only a nudge will move. Work merely
    # gone quiet is left out, since a turn Leaf stopped believing in may still be
    # running a long step, which is also why admission nudges only after a seen
    # ending; unpicked input asks the user even without one, since with no record
    # to see an interrupt the user's nudge is its only remedy.
    stranded = [
        item
        for item in obligations
        if item["state"] == "stalled" and item["reason"] in STRANDED
    ]

    # `presence` reads this wherever it asks whether anyone is there; a watch
    # question such as the Stop hook's still asks for the lease.
    # Nor is the agent away where the nudge the next input gets starts a turn
    # (`Harness.input_wakes`).
    taking_input = takes_input(present, turn) or (
        nudge_due(present, turn) and present["input_wakes"]
    )
    presence = "gone" if unheld else "here" if taking_input else "away"
    attended = presence in {"here", "away"}
    state = "waiting" if obligations or todos else "done"
    reason = None
    detail = ""
    detail_source = None
    ts = status.get("ts")
    dropped = status_dropped
    if attended and in_hand_now:
        # What the work *is* comes from the agent, on every harness: the line of the
        # newest item it has in hand. An observed step says a session is alive and
        # moving; it cannot say what the user is waiting for, and a step that replaced
        # the line would trade the one reading written for them for the one that
        # happens to be newest. So it stands beside the line as `observed`.
        start, (_, dropped) = max(in_hand_now, key=lambda pair: pair[0]["seq"])
        state, detail, ts = "running", start["text"], start["ts"]
        detail_source = {"event_id": start["id"], "item": start["item"]}
    elif attended and observed is not None:
        # A step the harness observed is Leaf's account, not the agent's line, so it
        # stands only as `observed` and the line stays empty for the agent to write.
        state, dropped, ts = "running", False, observed["ts"]
    elif attended and handling:
        # Opening an exact delivery into the claimant's running turn proves generic
        # page work even before the agent starts an item. It does not bind that
        # execution state back onto any other interaction; each update keeps its own
        # standing.
        latest = max(handling, key=lambda item: item.get("delivery_seq") or 0)
        state, ts, dropped = "running", latest["ts"], False
    elif attended and in_hand:
        # Items still in hand whose turn has gone quiet or ended: the page is stalled
        # on the newest one's line.
        start, (_, dropped) = max(in_hand, key=lambda pair: pair[0]["seq"])
        state, detail, ts = "stalled", start["text"], start["ts"]
        detail_source = {"event_id": start["id"], "item": start["item"]}
    elif presence == "here":
        dropped = False
    working = state == "running"
    if working and terminal:
        reason = "terminal"
    elif not working:
        # The stranded update the page is stalled on where nothing is in hand: the
        # page says why in that update's own reason, as its thread does.
        lead = None
        if presence != "here" and stranded:
            state = "stalled"
            if not in_hand:
                lead = max(stranded, key=strength)
        if state == "stalled":
            reason = "stopped" if dropped else lead["reason"] if lead else "quiet"
        if dropped:
            # A belief that lapsed is dated by when it lapsed, not by the start's own
            # last word: "last checked in just now" beside an amber dot would argue
            # with the dot. That is the turn's seen ending, or, for a start an earlier
            # turn wrote that no background work carried into this one, this turn's
            # opening, by which it had lapsed.
            ts = turn.ended.isoformat() if turn.ended else present["turn_opened"]
        elif lead and lead["reason"] != "undelivered":
            # So is an update a turn left: by that turn's ending where it was seen,
            # else by the update's own last evidence.
            ts = turn.ended.isoformat() if turn.ended is not None else lead["ts"]
    # Whose move changes the reading: the user's where a dialog in the agent's own
    # window holds the turn, or where only their nudge will move a stranded update.
    next_actor = (
        None
        if state == "done"
        else "user"
        if reason == "terminal"
        or (state == "stalled" and stranded and presence != "here")
        else "agent"
    )

    served_obligations = [
        {
            **item,
            "obligation": owing[item["input"]]["id"],
            "answer": owed_answer(item),
        }
        for item in obligations
    ]
    counts = Counter(
        "unseen" if not item["seen"] and item["state"] != "running" else item["state"]
        for item in obligations
    )
    for item in workflows:
        del item["queued"], item["handling"]
    return {
        "presence": presence,
        "state": state,
        "reason": reason,
        "next_actor": next_actor,
        "detail": detail,
        "detail_source": detail_source,
        # The step behind a working reading, reported whether or not it is also the
        # sentence, so a consumer can show both without asking which harness this is.
        # Only while the turn is at work or held by its own dialog: a step standing
        # beside "last checked in 30m ago" would argue with the amber dot the rest of
        # that reading wears.
        "observed": (observed.get("detail", "") if observed and working else ""),
        "observed_kind": observed["kind"] if observed and working else None,
        "counts": {
            kind: counts[kind] for kind in ("running", "waiting", "stalled", "unseen")
        },
        "ts": ts,
        "next_transition_at": min(deadlines).isoformat() if deadlines else None,
        "workflows": workflows,
        "todos": todos,
        "records": _stand_records(updates["all"], workflows),
        "obligations": served_obligations,
    }
