"""Where the agent's work stands, projected from durable evidence and the live claim.

The log says what is owed (`obligations`, `workflows`, `todos`). This module adds what
only the claim, the turn and the harness can say, and is the one producer of `running`
and `stalled` (`standing`): for each update's delivery, each update's record and each
to-do, and for the page.

The evidence, each dated by when it was written: the agent's newest `status`
event, which hands over saved source (`declaration`); a start is the agent's word
that it has the item it names in hand, which stands until it says otherwise
(`todos`, `start_holds`); the claim proves who holds the page and when its turn opened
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
from datetime import datetime, timedelta
from pathlib import Path
from typing import NamedTuple

from leaf.base.sessions import turn_open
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


def start_holds(start: dict, present: dict) -> bool:
    """Whether `start`, one the claimant's session wrote, still holds the item it took
    in hand: while the session's generation that wrote it lives (`sessions.SESSION`,
    `began`). The page reads the item in hand, with the age of the start, for exactly
    that long (`_start_age`, `in_hand`).

    The agent's word stands. A start ends where the agent says otherwise: a newer
    status of the item, its answer, or a `status` declaration, each of which the log
    records (`todos.item_starts`, `workflows.handed_over`). Turns don't end it, and
    neither does whether the harness reports background work, which never says which
    work carries which item. The user chose this over Leaf inferring, from that report,
    how long a session's work goes on. What keeps an agent from leaving an item it
    forgot reading On it is the running check (`marked_running`), which asks once, the
    first time a turn closes on the item, what carries it, and each prompt's list of
    the items still running, with their ages (`hook_transport`).

    A start names the turn it was written in, and a generation's turns are its own, so
    one naming the current turn is this generation's whatever its stamp says."""
    began = _moment(present.get("session_began"))
    return present["session_alive"] is True and (
        start.get("turn") == present["turn"]
        or (began is not None and began <= datetime.fromisoformat(start["ts"]))
    )


def holding_start(obligation: dict, state: dict) -> dict | None:
    """The start of the claimant's session that holds this update now
    (`start_holds`, `tasks.take_in_hand`), or None: the one in force on it
    (`workflows.handed_over`, `started_by`), written since the update was first
    handed toward the session."""
    delivered = obligation["handed_seq"] or obligation["seq"]
    return next(
        (
            start
            for start in obligation["started_by"]
            if start["session"] == state["claim_session"]
            and start["seq"] >= delivered
            and start_holds(start, state)
        ),
        None,
    )


def in_hand(obligation: dict, state: dict) -> bool:
    """Whether a start of the claimant's session holds this update now
    (`holding_start`)."""
    return holding_start(obligation, state) is not None


def item_ids(item: dict) -> set[str]:
    """The ids the agent's work on an owed update or a to-do is written under: its own,
    and for an update each item a start on it names, as a to-do over a widget does
    for the widget's actions (`workflows.handed_over`)."""
    if "input" in item:
        return {item["input"], *(start["item"] for start in item["started_by"])}
    return {item["id"]}


def left_owed(state: dict) -> list[dict]:
    """The owed answers the claimant's closed turn left (`turn_obligations`) with a
    ref the owner can use. An update with no usable ref is input again, which wakes a
    turn as input does (`delivery.deliverable`)."""
    return [
        obligation
        for obligation in turn_obligations(state)
        if "ref" in obligation["answer"]
    ]


def due_todos(state: dict) -> list[dict]:
    """Open to-dos that are ready or stalled (`waiting` or `stalled`: never started,
    or whose start no longer holds, `stopped`, or another session's went `quiet`),
    excluding `running` (including `terminal`), `later`, and `on_hold`."""
    return [
        todo
        for todo in state["activity"]["todos"]
        if todo["state"] in {"waiting", "stalled"}
    ]


def marked_running(state: dict) -> list[dict]:
    """The items the claimant's session has marked running and still holds
    (`start_holds`): each owed update a start of its holds (`holding_start`), and each
    open to-do one runs on. Each as `{"id", "ids", "text", "ts", "answer"}`: the id
    the agent names it by, which that start names; the ids its work is written under
    (`item_ids`); the start's line and moment; and, for an update, the operation that
    answers it (`answer_command`).

    Each prompt lists them with their ages, and the running check asks once what
    carries each the first time a turn closes on it (`delivery.reminded`): Stop's
    hold where no watch follows the turn, else the watch between turns
    (`wake.left_owed`)."""
    session = state["claim_session"]
    items: dict[str, dict] = {}
    for obligation in state["activity"]["obligations"]:
        if start := holding_start(obligation, state):
            items[start["item"]] = {
                "id": start["item"],
                "ids": item_ids(obligation),
                "text": start["text"],
                "ts": start["ts"],
                "answer": obligation["answer"],
            }
    for todo in state["activity"]["todos"]:
        start = todo["start"]
        if todo["state"] == "running" and start and start["session"] == session:
            items.setdefault(
                todo["id"],
                {
                    "id": todo["id"],
                    "ids": {todo["id"]},
                    "text": start["text"],
                    "ts": start["ts"],
                    "answer": None,
                },
            )
    return list(items.values())


def _minutes(ts: str, now: datetime) -> int:
    return int((now - datetime.fromisoformat(ts)) / timedelta(minutes=1))


def _running_named(items: list[dict], now: datetime) -> str:
    return "; ".join(
        f"{item['id']} (\u201c{item['text']}\u201d, for {_minutes(item['ts'], now)} min)"
        for item in items
    )


def running_list(items: list[dict], now: datetime) -> str:
    """What each prompt says of the items the agent has marked running
    (`marked_running`): each with its line and how long it has stood. They read On
    it, with that age, until the agent answers or settles them."""
    one = len(items) == 1
    return (
        f"{len(items)} item{'' if one else 's'} you marked running "
        f"read{'s' if one else ''} On it until you answer or settle "
        f"{'it' if one else 'each'}: {_running_named(items, now)}"
    )


def running_check(items: list[dict], page_dir: Path, now: datetime) -> str:
    """What the running check asks of the items the agent left marked running on the
    page at `page_dir` as its turn closed (`marked_running`): what carries each past
    the turn, or to settle it, with the operation that settles each. Leaf asks once
    while each stays running."""
    settles = "; ".join(
        f"{item['id']} with {answer_command(item['answer'], page_dir)}"
        if item["answer"]
        else f"{item['id']} with `leaf task status {page_dir} {item['id']} "
        'later|on-hold --text "<what>"|done|dropped`'
        for item in items
    )
    return (
        f"your turn left {len(items)} item{'s' if len(items) != 1 else ''} marked "
        f"running: {_running_named(items, now)}. If work of yours carries one past "
        "this turn, such as a background agent, a command or a wait on CI, say what "
        f'with `leaf task status {page_dir} <id> running --text "<what carries it>"`. '
        f"Otherwise settle it: {settles}. Leaf asks this once while each stays running"
    )


def todo_choices(todos: list[dict], page_dir: Path) -> str:
    """Name active to-dos on the page at `page_dir` that nothing has in hand, and what
    the agent can do with each, as every reminder of one says it."""
    named = "; ".join(f"{todo['id']} ({todo['prompt']['text']})" for todo in todos)
    return (
        f"Leaf sees no work of yours going on for {len(todos)} active "
        f"to-do{'s' if len(todos) != 1 else ''}: {named}. Set each with "
        f"`leaf task status {page_dir} <id> ...`: "
        '`running --text "<what you are doing>"` if you go on with it; '
        '`on-hold --text "<what>"` if it waits on anything else; `later` to defer it; '
        'or `done|dropped --text "<detail>"` to end it'
    )


def turn_obligations(state: dict) -> list[dict]:
    """The owed answers that hold the claimant's turn open, which its prompt names:
    the blocking ones no start holds (`in_hand`).

    A start is the agent's answer for now, shown beside the update, and work that
    outlasts the turn runs in background workers whose results wake a later turn
    (`references/conversation-loop.md`, "Long-running work"). So the turn that
    started the update may end over it, and its start stands until the agent says
    otherwise (`start_holds`); the running check asks once what carries it
    (`marked_running`). Idling still refuses over a started update, since closing the
    page answers nothing."""
    return [
        obligation
        for obligation in blocking_obligations(state)
        if not in_hand(obligation, state)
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
    stamps closed, in the background for as long as the record keeps it. A command
    left running, such as a dev server or a Monitor, reads `idle`, and isn't
    `Turn.busy`, so the page doesn't read working for as long as one runs while the
    agent waits on the user. The page reads working through a command only by a
    start."""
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
    (`_start_age`), a step ends with its turn, and another session's step never
    runs."""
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


def _start_age(start: dict, present: dict, now: datetime) -> tuple[bool, bool]:
    """How quiet a start is, and whether dropped: a start of the claimant's session
    that no longer holds what it took in hand (`start_holds`), or another session's
    start unheard for the working grace. A start of the claimant's that holds never
    goes quiet: the agent's word stands, and the page shows how old it is."""
    same_session = bool(
        start.get("session") and start["session"] == present.get("claim_session")
    )
    if not same_session:
        return _quiet(start["ts"], now, WORKING_GRACE), False
    if not start_holds(start, present):
        return True, True
    return False, False


def _stand_workflows(
    evidence: list[dict],
    present: dict,
    now: datetime,
    *,
    held: bool,
    turn: Turn,
    owed: set[str],
    on_it: dict[str, str],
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
    (`on_it`, `work_state.lined`), as the line a line fork posts, is at work, dated
    by that message, as a start dates an update it holds.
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
            quiet, dropped = _start_age(start, present, now)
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
                state, item["ts"] = "running", on_it[item["input"]]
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
            quiet, dropped = _start_age(start, present, now)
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
    on_it: dict[str, str] | None = None,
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
    agent's came after, each with when that message was said (`work_state.lined`).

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
    unheld = present["session_alive"] is False or (
        present["session_alive"] is None and not present["listening"]
    )
    held = not unheld
    workflows, aging, sent = _stand_workflows(
        interaction_evidence,
        present,
        now,
        held=held,
        turn=turn,
        owed=owed,
        on_it=on_it or {},
    )
    todos, todo_aging = _stand_todos(log.owed, present, now, held=held)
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
        (turn.until, timedelta()),
        *((_moment(ts), PICKUP_GRACE) for ts in sent),
        *(
            (_moment(start["ts"]), WORKING_GRACE)
            for start, _age in in_hand
            if start.get("session") != present.get("claim_session")
        ),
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
            # generation of the session wrote, this turn's opening, by which it had
            # lapsed.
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
