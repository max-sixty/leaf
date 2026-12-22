"""Where the agent's work stands, projected from durable evidence and the live claim.

The log says what is owed (`questions`, `workflows`, `tasks`). This module adds what
only the claim, the turn and the harness can say, and is the one producer of `running`
and `stalled` (`standing`): for each update's delivery, each update's task and each
of the agent's own tasks, and for the page.

The evidence, each dated by when it was written: the agent's newest `handover`
event, which hands over saved source (`handover`); a start is the agent's word
that it has the item it names in hand, which stands until it says otherwise
(`tasks`, `start_holds`); the claim proves who holds the page and when its turn opened
and closed; a pickup proves a delivery; the harness's own record says what its
session is doing.

The page's reading is a lossy headline over the agent's side of all of it, in the same
words: `running` while its turn is at work (including while held by a dialog in its own
window) or anything stands in hand, `stalled` when the turn holding an update has gone
silent (`reason` `quiet`) or when nothing takes input and an update's task is stranded
(`stopped` or `undelivered`), `waiting` while any other current work (an update or
non-deferred own task) is owed, and `idle` when none is (including pages with only `later`
own tasks). A start that no longer stands shows on its own item and says nothing of the
page. Its `intervention` says explicitly when the page asks an operational action of
the user—independent of On Me and never hidden behind a stall reason: `terminal` for a
dialog in the agent's own window, `relay` when updates wait that Leaf can't bring the
session, `nudge` when away with a stranded update, `reclaim`
when no session holds the page while updates still await an answer, or None. `presence`
says whether anyone is there to take input: `here`, `away` between turns, or `gone` when
no session holds the page. Every reader—browser chrome, Fleet, hooks and agent-facing
state—takes this one answer.
"""

from collections import Counter
from datetime import datetime, timedelta
from operator import itemgetter
from pathlib import Path
from typing import TYPE_CHECKING, NamedTuple

from leaf.base.sessions import turn_open
from leaf.base.standing import STRANDED, strength
from leaf.records.goals import goal_leads, waits_on_step
from leaf.records.tasks import answer_address, last_start

if TYPE_CHECKING:
    from leaf.records.work_reading import WorkReading

WORKING_GRACE = timedelta(minutes=15)
PICKUP_GRACE = timedelta(minutes=2)
# The steps the harness's own record can say the session is at (`Turn.step`, and the
# served state's `WorkKind`): at work, or waiting on the user in the agent's own
# terminal, at a dialog whose kind, approval or question, the harness does not say.
WORKING = "working"
TERMINAL = "terminal"
# What a Working status adds while the session works on after its turn ended.
BACKGROUND_DETAIL = "in the background"


def handover(events: list) -> dict:
    """When the agent last handed the page over in `events`, or `{}` before the first
    `handover`, which hands over saved source and puts down earlier starts."""
    for event in reversed(events):
        if event["kind"] == "handover":
            return {"ts": event["ts"]}
    return {}


def _moment(value: str | None) -> datetime | None:
    # Every stamp read here is Leaf's own `now_iso`, or None where nothing was stamped.
    return datetime.fromisoformat(value) if value else None


def _quiet(ts: str | None, now: datetime, grace: timedelta) -> bool:
    written = _moment(ts)
    return bool(written and now - written >= grace)


def _answer_bindings(workflows: list[dict], present: dict) -> dict[str, dict]:
    """Take each workflow's `pickup_refs` off it, and return, by input, the `ref`
    recorded under the page's current claim (`workflows`, `pickup_refs`) where there
    is one.

    A reference authorizes only the claim its delivery was captured under, and
    `post_reply` refuses it once another session claims the page, so a ref
    captured under an earlier owner is withheld. The update is then deliverable to
    the new owner again (`delivery.deliverable`), whose pickup records its ref."""
    bindings = {}
    for item in workflows:
        usable = item.pop("pickup_refs", {}).get(present.get("claim_session"))
        bindings[item["input"]] = {"ref": usable} if usable is not None else {}
    return bindings


def answer_command(answer: dict, page_dir: Path) -> str:
    """The one operation that settles an update's task on the page at `page_dir`, as
    every refusal and reminder naming one says it."""
    if answer["kind"] == "reply":
        return reply_command(answer, page_dir)
    return f"`leaf task status {page_dir} {answer['action']} done`"


def reply_command(answer: dict, page_dir: Path) -> str:
    """The `leaf thread reply` that answers a reply `answer`.

    It names the exact `ref` its update's pickup recorded where the page's owner can
    still use it (`_answer_bindings`). An update the owner holds no ref for, as one
    the page has not received or one another session received before the page
    changed hands, is deliverable (`delivery.deliverable`). Minting a ref here would
    deliver the page's whole pending batch and mark its other input Delivered
    unseen, so the command names the `leaf wait` that delivers it, after the claim
    its ack needs where this command's session does not hold the page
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


def unanswered(answers: list[dict], page_dir: Path, of: str = "") -> str:
    """Say how many user updates on the page at `page_dir` have no answer and name
    what answers each. `of` narrows which updates these are, such as the
    acknowledged ones."""
    commands = "; ".join(answer_command(item["answer"], page_dir) for item in answers)
    updates = f"user update{'s' if len(answers) != 1 else ''}"
    return (
        f"{len(answers)} {of + ' ' if of else ''}{updates} with no answer ({commands})"
    )


def acknowledged_answers(state: dict) -> list[dict]:
    """The answers owed whose updates the page cursor has passed. A delivery brings
    one back only to an owner holding no usable ref for it (`delivery.unreferenced`)."""
    return [
        item for item in state["activity"]["answers"] if item["seq"] <= state["cursor"]
    ]


def blocking_answers(state: dict) -> list[dict]:
    """The answers owed that keep the agent from idling the page, and from which
    the Stop hook takes the ones that hold its turn (`turn_answers`).

    `leaf page close` refuses over exactly these: the acknowledged updates nothing
    else is set to answer. An update in Codex's queue is unread until a turn reads it, as
    its own `leaf delivery read` or that turn's hooks record, and counts from then
    on."""
    return [item for item in acknowledged_answers(state) if not item["queued"]]


def start_holds(start: dict, present: dict) -> bool:
    """Whether `start`, written by the claimant's session, is still active under the
    session's current generation (`sessions.SESSION`, `began`, `_lapse`, `in_hand`).

    See `src/leaf/session-lifetime.md` ("Workflows and tasks") for when a start
    ends (`tasks.item_starts`, `workflows.handed_over`), why turns and harness
    background-work reports don't end it, and how prompts and the running check
    (`marked_running`) keep forgotten starts visible.

    A start names the turn it was written in, and a generation's turns are its own, so
    one naming the current turn belongs to this generation regardless of its timestamp."""
    began = _moment(present.get("session_began"))
    return present["session_alive"] is True and (
        (present.get("turn") is not None and start.get("turn") == present["turn"])
        or (began is not None and began <= datetime.fromisoformat(start["ts"]))
    )


def holding_start(owed: dict, state: dict) -> dict | None:
    """The start of the claimant's session that holds this update now
    (`start_holds`, `tasks.take_in_hand`), or None: the one in force on it
    (`workflows.handed_over`, `started_by`), written since the update was first
    handed toward the session."""
    delivered = owed["handed_seq"] or owed["seq"]
    return next(
        (
            start
            for start in owed["started_by"]
            if start["session"] == state["claim_session"]
            and start["seq"] >= delivered
            and start_holds(start, state)
        ),
        None,
    )


def in_hand(owed: dict, state: dict) -> bool:
    """Whether a start of the claimant's session holds this update now
    (`holding_start`)."""
    return holding_start(owed, state) is not None


def item_ids(item: dict) -> set[str]:
    """The ids the agent's work on a task is written under: its own, and for an
    update's task each item a start on it names, as an own task over a widget does for
    the widget's actions (`workflows.handed_over`)."""
    if "input" in item:
        return {item["input"], *(start["item"] for start in item["started_by"])}
    return {item["id"]}


def answers_left(state: dict) -> list[dict]:
    """The answers owed that the claimant's closed turn left (`turn_answers`) with a
    ref the owner can use. An update with no usable ref is input again, which wakes a
    turn as input does (`delivery.deliverable`)."""
    return [item for item in turn_answers(state) if "ref" in item["answer"]]


def due_own_tasks(state: dict) -> list[dict]:
    """Open own tasks that are ready or stalled (`waiting` or `stalled`: never started,
    or whose start no longer holds, `stopped`, or another session's went `quiet`),
    excluding `running` (including `terminal`), `later`, `on_hold`, and a goal that
    only waits on one of its steps (`goals.waits_on_step`)."""
    return [
        task
        for task in state["activity"]["own_tasks"]
        if task["state"] in {"waiting", "stalled"} and not waits_on_step(task)
    ]


def marked_running(state: dict) -> list[dict]:
    """The items the claimant's session has marked running and still holds
    (`start_holds`): each update's task a start of its holds (`holding_start`), and each
    open own task one runs on. Each as `{"id", "ids", "text", "ts", "answer"}`: the id
    the agent names it by, which that start names; the ids its work is written under
    (`item_ids`); the start's line and moment; and, for an update, the operation that
    answers it (`answer_command`).

    Each prompt lists them with their ages, and the running check asks once what
    carries each the first time a turn closes on it (`delivery.reminded`): Stop's
    hold where no watch follows the turn, else the watch between turns
    (`wake.left_owed`)."""
    session = state["claim_session"]
    items: dict[str, dict] = {}
    for owed in state["activity"]["answers"]:
        if start := holding_start(owed, state):
            items[start["item"]] = {
                "id": start["item"],
                "ids": item_ids(owed),
                "text": start["text"],
                "ts": start["ts"],
                "answer": owed["answer"],
            }
    for task in state["activity"]["own_tasks"]:
        start = task["start"]
        if task["state"] == "running" and start and start["session"] == session:
            items.setdefault(
                task["id"],
                {
                    "id": task["id"],
                    "ids": {task["id"]},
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
        'later|on_hold --text "<what>"|done|dropped`'
        for item in items
    )
    return (
        f"your turn left {len(items)} item{'s' if len(items) != 1 else ''} marked "
        f"running: {_running_named(items, now)}. If work of yours carries one past "
        "this turn, such as a worker, a command or a wait on CI, say what "
        f'with `leaf task status {page_dir} <id> running --text "<what carries it>"`. '
        f"Otherwise settle it: {settles}. Leaf asks this once while each stays running"
    )


def own_task_choices(own_tasks: list[dict], page_dir: Path) -> str:
    """Name waiting own tasks on the page at `page_dir` that nothing has in hand, and
    what the agent can do with each, as every reminder of one says it."""
    named = "; ".join(f"{task['id']} ({task['prompt']['text']})" for task in own_tasks)
    return (
        f"Leaf sees no work of yours going on for {len(own_tasks)} waiting "
        f"task{'s' if len(own_tasks) != 1 else ''}: {named}. Set each with "
        f"`leaf task status {page_dir} <id> ...`: "
        '`running --text "<what you are doing>"` if you go on with it; '
        '`on_hold --text "<what>"` if it waits on anything else; `later` to defer it; '
        'or `done|dropped --text "<detail>"` to end it'
    )


def turn_answers(state: dict) -> list[dict]:
    """The blocking answers owed that hold the claimant's turn open: those with no
    active start (`in_hand`). See `src/leaf/session-lifetime.md` ("Workflows and tasks")."""
    return [item for item in blocking_answers(state) if not in_hand(item, state)]


class Turn(NamedTuple):
    """The claimant session's current turn, as the one reading every rule of the
    fold takes: whether it is running; when it was seen to end, where something saw
    that; when an open turn was last renewed, from which its stamps alone are believed
    for the working grace; and the step the harness's own record says the session is at
    (`WORKING` or `TERMINAL`), with when that began."""

    running: bool
    ended: datetime | None = None
    renewed: datetime | None = None
    step: str | None = None
    step_since: datetime | None = None


def claimant_turn(present: dict, events: list, now: datetime) -> Turn:
    """Whether the claimant's turn is running, from every piece of evidence,
    each dated by when it was written, the newest deciding.

    The claim's stamps are the spine: the prompt hook or an App Server client opens
    the turn, a prompt or delivery into an open turn renews its stamp, and the Stop
    hook or an App Server client closes it. Not every harness runs a hook on
    interruption, so an open stamp is believed only while something in that turn
    renewed it within the working grace: its last opening, or the agent's newest
    declaration (a handover, or a start the claimant wrote). Past that nothing says
    whether it runs, which reads as not running without calling it ended.

    The harness's own record (`Harness.live_turn`) adds what no hook sees. Its `idle`,
    where newer than the turn's opening, ends the turn at that moment (an interrupt),
    whatever is written on the page afterwards. Its `terminal`, where newer than the
    stamps, is a dialog open now, whether or not the stamps say a turn is open. Its
    `busy` says the session works: in the open turn, past the grace too, and after a
    turn the stamps closed. It never says a turn runs, since the harness keeps it
    across turn endings while background work runs, so it keeps no delivery in a turn
    past the grace. An open turn dates it by the turn's opening, since the harness's own
    date starts again as the user answers each dialog. After a turn the stamps closed,
    its own beginning dates it where that is newer, as when a comment wakes an idle
    session and no hook has opened the turn yet. A command left running, such as a dev
    server or a Monitor, reads `idle`, so the page doesn't read working for as long as
    one runs while the agent waits on the user. The page reads working through a command
    only by a start."""
    opened = _moment(present.get("turn_opened"))
    closed = _moment(present.get("turn_closed"))
    if present["session_alive"] is not True:
        return Turn(False, ended=closed)
    live = present.get("live_turn") or {"state": None, "since": None}
    said, since = live["state"], _moment(live["since"])
    newest = max(filter(None, (opened, closed, since)), default=None)
    step = step_since = None
    if said == "busy":
        step, step_since = WORKING, newest
    elif said == TERMINAL and since == newest:
        step, step_since = TERMINAL, since
    if not turn_open(present) or opened is None:
        return Turn(False, ended=closed, step=step, step_since=step_since)
    if step == TERMINAL:
        return Turn(True, step=step, step_since=step_since)
    if said == "idle" and since and since >= opened:
        return Turn(False, ended=since)
    renewals = (
        opened,
        _moment(present["handover"].get("ts")),
        _moment(last_start(events, present["claim_session"])),
    )
    renewed = max(filter(None, renewals))
    return Turn(
        now - renewed < WORKING_GRACE,
        renewed=renewed,
        step=step,
        step_since=opened if step else None,
    )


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


def source_handed_over(present: dict, turn: Turn, saved: int) -> bool:
    """Whether the claimant has handed over a source saved at `saved`, in nanoseconds
    since the epoch: its turn is not running (closed, interrupted, quiet, dead, or no
    claimant), or it handed the page over (`present["handover"]["ts"]`) in that save's
    millisecond or later, since the handover keeps its time only to the millisecond.

    Both post-change tasks on a served page read this one decision: the served state
    surfaces a failing save's `source_error` to the browser once handed over
    (`served_state.service.LivePage`), and the server's render check waits for
    handover before reading (`handover_pass.HandoverPass`, which also waits `QUIET_S`
    to coalesce post-handover writes before starting Chrome)."""
    if not turn.running:
        return True
    declared = _moment(present["handover"].get("ts"))
    return (
        declared is not None
        and round(declared.timestamp() * 1000) >= saved // 1_000_000
    )


def _lapse(start: dict, present: dict, now: datetime) -> str | None:
    """Why `start` no longer stands, as its item's `reason`, or None while it does. The
    claimant's own stands until its session's generation ends (`start_holds`), and the
    page shows how old it is. Another session's stopped as the claimant took the page,
    and one written since goes quiet once unheard for the working grace. The claim is
    the evidence because nothing tells the page what became of the other session: one
    that has let the page go can live on for days."""
    if start.get("session") and start["session"] == present.get("claim_session"):
        return None if start_holds(start, present) else "stopped"
    written, taken = datetime.fromisoformat(start["ts"]), present.get("claimed_at")
    if taken and written < datetime.fromisoformat(taken):
        return "stopped"
    return "quiet" if _quiet(start["ts"], now, WORKING_GRACE) else None


def _stand_workflows(
    evidence: list[dict],
    present: dict,
    now: datetime,
    *,
    held: bool,
    turn: Turn,
    owed: set[str],
    on_it: dict[str, str],
) -> tuple[list[dict], dict[str, dict], list[str]]:
    """Say where each workflow stands (`standing`) from its delivery evidence and the
    claimant's turn. Returned beside them: for each update a start holds, that start,
    whose line the page reading below shows; and when each update no harness has carried
    was sent, whose pickup grace is a moment the reading changes at.

    A start that stands is the agent at work. One that lapsed leaves the update
    `stalled` with the reason (`_lapse`). Without a start, an update a turn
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
    starts = {}
    sent = []
    left = []
    for raw in evidence:
        item = dict(raw)
        start = item.pop("start")
        pickup = item.pop("pickup")
        state, reason, taken_in = "waiting", None, pickup == "opened"
        handling = False
        if item.pop("handed_back"):
            state, reason, taken_in = "waiting", "handed_back", True
        elif start is not None and held:
            item["ts"] = start["ts"]
            taken_in = True
            state, reason = "stalled", _lapse(start, present, now)
            if reason is None:
                state = "running"
                starts[item["id"]] = start
        else:
            if start is not None:
                item.update(detail=None, detail_seq=None, agent=None, session=None)
            if pickup == "opened":
                in_turn = (
                    item["delivery_session"] == present.get("claim_session")
                    and item["delivery_turn"] == present["turn"]
                )
                handling = in_turn and turn.running
                if not handling and item["task"] in owed:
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
            taken_in=taken_in,
            # A start on a queued update is the agent taking it up ahead of the queue.
            queued=pickup == "queued" and not (start is not None and held),
            handling=handling,
        )
        result.append(item)
    covered = {item["task"] for item in result if item["id"] in starts}
    for item in left:
        if item["task"] in covered:
            item["state"], item["reason"] = "waiting", None
    return result, starts, sent


def _stand_own_tasks(
    own_tasks: list[dict],
    present: dict,
    now: datetime,
    *,
    held: bool,
) -> tuple[list[dict], dict[str, dict]]:
    """Say where each open own task stands as an update a start holds does, and
    return beside them, for each own task a start holds, that start. An own task
    nothing has started keeps its durable state (`waiting`, `later`, or `on_hold`); one
    whose start lapsed is `stalled` and keeps the line it last said. Nobody holding the
    page has nothing in hand, so an unheld page's own tasks keep their durable state with
    no start."""
    result = []
    starts = {}
    for raw in own_tasks:
        task = dict(raw)
        start = task["start"]
        if start is not None and held:
            task["state"], task["reason"] = "stalled", _lapse(start, present, now)
            if task["reason"] is None:
                task["state"] = "running"
                starts[task["id"]] = start
        else:
            task["start"] = None
        result.append(task)
    return result, starts


def _stand_records(updates: list[dict], workflows: list[dict]) -> list[dict]:
    """Each update's task standing where the strongest workflow serving it does
    (`standing.strength`, then the newer input), which `workflow` names."""
    serving: dict[str, list[dict]] = {}
    for item in workflows:
        if item["task"] is not None:
            serving.setdefault(item["task"], []).append(item)
    records = []
    for record in updates:
        record = dict(record)
        if record["state"] != "ended" and (held := serving.get(record["id"])):
            strongest = max(held, key=lambda item: (strength(item), item["seq"]))
            record.update(
                state=strongest["state"],
                reason=strongest["reason"],
                taken_in=strongest["taken_in"],
                workflow=strongest["id"],
            )
        records.append(record)
    return records


def canonical_activity(
    present: dict,
    work: "WorkReading",
    now: datetime,
    turn: Turn,
    *,
    on_it: dict[str, str],
) -> dict:
    """Read `work` as it stands in the claimant's turn. The result gives the
    standing of each workflow in `workflows`, update task in `records` and open
    own task in `own_tasks`.

    `answers` are the answers the agent owes: for each update's task whose next
    actor is the agent, the workflow of the input it names, carrying the task's id as
    `task`, whether a harness queue holds it (`queued`) and, as `answer`, the
    operation that answers it (`tasks.answer_address`) with what its workflow
    gives it: the markup a stamped version must hold, and its pickup's `ref`
    (`_answer_bindings`). `on_it` are the waiting turns a progress message of the
    agent's came after, each with when that message was said (`work_state.lined`).

    `counts` are the answers owed, each counted once: as `undelivered` where no turn has
    taken its update in and nothing is at work on it, so one a line fork's line stands
    after counts as `running`, and otherwise by where its update stands.

    `detail_source` preserves the selected start's event and item identity when
    its authored words supply the status's detail. Harness observations and handovers
    have no exact input source. Consumers never recover one
    by matching the displayed words."""
    handed = present["handover"]
    updates = work.updates["all"]
    owing = {
        record["source"]["id"]: record
        for record in updates
        if record["next_actor"] == "agent"
    }
    owed = {record["id"] for record in owing.values()}
    unheld = present["session_alive"] is False or (
        present["session_alive"] is None and not present["listening"]
    )
    held = not unheld
    workflows, starts, sent = _stand_workflows(
        work.workflows,
        present,
        now,
        held=held,
        turn=turn,
        owed=owed,
        on_it=on_it,
    )
    own_tasks, own_starts = _stand_own_tasks(
        work.log.open_own_tasks, present, now, held=held
    )
    bindings = _answer_bindings(workflows, present)

    def owed_answer(item: dict) -> dict:
        return {
            **answer_address(owing[item["input"]]),
            **bindings[item["input"]],
        }

    # The agent's word on each item it has in hand.
    in_hand = {**starts, **own_starts}

    # A dialog in the agent's own window holds whatever its turn has in hand: the
    # user's answer there is the move that frees it, while the turn stays `running`.
    # It holds each update the agent has not started too, since nothing reaches the
    # agent before that answer.
    if turn.step == TERMINAL:
        for item in (*workflows, *own_tasks):
            start = in_hand.get(item["id"])
            if (
                start is not None
                and start.get("session") == present.get("claim_session")
                and start.get("turn") == present["turn"]
            ):
                item["reason"] = TERMINAL
        for item in workflows:
            if item["reason"] == "undelivered" or (
                item["state"] == "waiting" and item["reason"] is None
            ):
                item["state"], item["reason"] = "waiting", TERMINAL
    leads = goal_leads(work.steps, [*own_tasks, *work.questions["all"]])
    for task in own_tasks:
        task["leading"] = leads.get(task["id"])

    # Every moment at which some belief above lapses, each as a moment and the
    # grace that runs from it. Consumers decide nothing locally and ask this fold
    # for the next complete reading when it arrives. A live harness's word moves
    # without a deadline, and the presence token carries it.
    lapses = [
        (turn.renewed, WORKING_GRACE),
        *((_moment(ts), PICKUP_GRACE) for ts in sent),
        *(
            (_moment(start["ts"]), WORKING_GRACE)
            for start in in_hand.values()
            if start.get("session") != present.get("claim_session")
        ),
    ]
    deadlines = [
        moment + grace for moment, grace in lapses if moment and moment + grace > now
    ]

    # Page activity counts the updates the agent owes, one per task. A receipt
    # reports delivery for every update the user handed over, but an update that owes
    # nothing, an input a newer one in its thread answers through, and a failed
    # answer the user must resend are no work the status may promise the agent
    # picks up.
    answers = [item for item in workflows if item["input"] in owing]
    # The updates the claimant's running turn took in and has not started.
    handling = [item for item in answers if item["handling"]]
    # Updates' tasks that stalled with the agent to act: left by a turn seen to end
    # or be interrupted before answering, or still unpicked past the pickup grace.
    # With nothing taking input, these are what only a nudge will move. Work merely
    # gone quiet is left out, since a turn Leaf stopped believing in may still be
    # running a long step, which is also why admission nudges only after a seen
    # ending; unpicked input asks the user even without one, since with no record
    # to see an interrupt the user's nudge is its only remedy.
    stranded = [
        item
        for item in answers
        if item["state"] == "stalled" and item["reason"] in STRANDED
    ]

    # `presence` reads this wherever it asks whether anyone is there; a watch
    # question such as the Stop hook's still asks for the lease.
    # Nor is the agent away where the nudge the next input gets starts a turn
    # (`Harness.input_wakes`).
    # An update that the last wake didn't bring the agent isn't reaching it, though a
    # watch may run or a nudge be possible.
    woken = _moment(present["unanswered_wake"])
    missed = woken is not None and any(
        not item["taken_in"] and _quiet(item["ts"], woken, timedelta())
        for item in answers
    )
    taking_input = not missed and (
        takes_input(present, turn)
        or (nudge_due(present, turn) and present["input_wakes"])
    )
    presence = "gone" if unheld else "here" if taking_input else "away"
    attended = presence in {"here", "away"}
    # What the agent took in and left. Where its turn went quiet with nothing to say it
    # ended, that is so whoever takes the next input: it doesn't await the user.
    silent = turn.renewed is not None and not turn.running
    left = [
        item
        for item in answers
        if item["state"] == "stalled"
        and (silent if item["reason"] == "quiet" else presence != "here")
    ]
    reason, detail, detail_source, ts = None, "", None, handed.get("ts")
    if attended and in_hand:
        # What the work *is* comes from the agent, on every harness: the line of the
        # newest item it has in hand. The step the harness observes says a session is
        # alive and moving and cannot say what the user is waiting for, so it stands
        # beside the line as `observed`.
        start = max(in_hand.values(), key=itemgetter("seq"))
        state, detail, ts = "running", start["text"], start["ts"]
        detail_source = {"event_id": start["id"], "item": start["item"]}
    elif attended and turn.step is not None:
        # Leaf's account, not the agent's line, which stays empty for it to write.
        assert turn.step_since is not None
        state, ts = "running", turn.step_since.isoformat()
    elif attended and handling:
        # A delivery opened into the claimant's running turn is page work even before
        # the agent starts an item.
        latest = max(handling, key=lambda item: item["delivery_seq"] or 0)
        state, ts = "running", latest["ts"]
    elif left:
        # Dated by when the agent was last seen there: as it handed the page over, or
        # as its turn ended or, where nothing saw that, was last renewed.
        state, reason = "stalled", max(left, key=strength)["reason"]
        seen = max(
            filter(None, (_moment(ts), turn.ended or turn.renewed)), default=None
        )
        ts = seen and seen.isoformat()
    elif answers or any(
        task["state"] != "later" and not waits_on_step(task) for task in own_tasks
    ):
        state = "waiting"
    else:
        state = "idle"
    working = state == "running"
    # A session the harness has called busy since before its turn ended works on in the
    # background, as a coordinator does while its workers run.
    background = turn.step == WORKING and turn.step_since == turn.ended
    # Explicit operational intervention asked of the user, kept separate from On Me and
    # never hidden behind a stall reason: a terminal dialog holds the turn, updates Leaf
    # can't bring the session need the user to have the agent read them, a stranded
    # update while away needs a nudge, and owed updates on an unheld page need a claim.
    intervention = (
        "terminal"
        if working and turn.step == TERMINAL
        else "relay"
        if not working
        and presence == "away"
        and answers
        and not present["input_reaches"]
        else "nudge"
        if not working and presence == "away" and stranded
        else "reclaim"
        if presence == "gone" and answers
        else None
    )

    served_answers = [
        {
            **item,
            "task": owing[item["input"]]["id"],
            "answer": owed_answer(item),
        }
        for item in answers
    ]
    counts = Counter(
        "undelivered"
        if not item["taken_in"] and item["state"] != "running"
        else item["state"]
        for item in answers
    )
    for item in workflows:
        del item["queued"], item["handling"]
    return {
        "presence": presence,
        "state": state,
        "reason": reason,
        "intervention": intervention,
        "detail": detail,
        "detail_source": detail_source,
        # The step behind a working reading, reported whether or not it is also the
        # sentence, so a consumer can show both without asking which harness this is.
        # Only while the turn is at work or held by its own dialog: a step standing
        # beside "last checked in 30m ago" would argue with the amber dot the rest of
        # that reading wears.
        "observed": BACKGROUND_DETAIL if working and background else "",
        "observed_kind": turn.step if working else None,
        "counts": {
            kind: counts[kind]
            for kind in ("running", "waiting", "stalled", "undelivered")
        },
        "ts": ts,
        "next_transition_at": min(deadlines).isoformat() if deadlines else None,
        "workflows": workflows,
        "own_tasks": own_tasks,
        "records": _stand_records(updates, workflows),
        "answers": served_answers,
    }
