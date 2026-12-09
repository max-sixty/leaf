"""The prompt, tool-boundary and Stop hooks' output for a session that owns pages.

`carry_turn` builds what the prompt hook (`UserPromptSubmit`), tool-boundary hooks
(`PostToolBatch` / `PostToolUse`), and Stop add to a turn, across every harness
delivery receipt mode (`Harness.delivery_receipt`). On Claude Code, Pi, and
Antigravity these hooks freeze pending input into a delivery and hand it over
inline or as a pointer; on Codex (`record`), `PostToolUse` and `Stop` offer
from `codex.offer_hook_delivery` through the same Stop rule and reminders. `hooks`
calls in here for pages the session owns and for a prompt that could not serve one
of its pages again (`reconnect`).

Claude Code runs the prompt hook as every turn begins, including a turn opened by a
background task's end, and adds its output to the turn's context; the Stop hook's
output continues the turn (`Harness.hook_context`). Leaf's Pi extension
(`hooks/pi.ts`) calls both hooks and commits their output to the session.

The Stop hook continues the turn for a page with no running watcher that has
input pending or a status other than idle, and for each owed answer no start
holds (`activity.turn_obligations`) where no watch follows the turn
(`stop_continues`). A repeated Stop (`stop_hook_active`) continues only for a
newly delivered update that owes an answer. Where a watch follows the turn, the
turn ends on the answer it wrote rather than on one more message about the owed
update, which Claude Code's focus view would show in its place; the watch wakes a
turn of its own whose prompt hook names the update, once per delivery of it
(`session.left_owed`).

Where a watch between turns (`Harness.watches_between_turns`) follows the session,
Stop hands no input over: the watch wakes once the turn closes and opens a turn whose
prompt hook does. Continuing the turn for the input would have the agent write one
more message, and a harness that shows each turn's final message alone, as Claude
Code's focus view does, would show that reply in place of the answer the turn had
written. Under plain `--print`, or a Codex task that waits with `leaf wait`, nothing
opens that turn, so Stop hands the input into the turn it continues. Codex's queue
adapter would open one on a pointer Codex shows as the user's own message, which is
noisier than the extra message, so Stop hands the input in there too.

For an update already picked up and still owed an answer, the hook reminds the
agent by naming the delivery that holds its answer reference. An update the page's
current owner holds no usable reference for, as when another session received it
before the page changed hands, is deliverable again (`delivery.deliverable`), so
it is input rather than a reminder: the hook hands it over with the owner's other
input, or leaves it to the later turn that takes them.

The hook records an inline delivery as opened in the turn itself (`receive_held`),
so the updates read Delivered without waiting for the model, and the envelope's
`receipt` is `"confirmed"` (`acknowledge` is null). It hands inline only the batches it
recorded: an inline batch left unrecorded would stay pending, and every later hook would
offer it again as new. A batch can still be refused, as when the page changed hands after
`read_plans` read it, and its input stays pending for whoever holds the page. A
delivery whose context the harness wouldn't show the model whole goes as a pointer
(`Harness.fits_hook_context`), as does one the hook recorded none of; reading the final
part of `leaf delivery read` confirms it. A pointer never follows a recorded batch, whose
opened pickup would read as handed into the turn, and under Pi as received, though
the model read none of it.

A pointer's input stays unconfirmed until its reader confirms it via `leaf delivery
read` (or `leaf delivery ack`), so a later tool boundary of the same turn would freeze
it again and point at it under a new id, and the model would read the same input two or
more times. A tool boundary carries only new input, so the hook notes each page it
points at since the turn last opened (`sessions.SESSION_RUNTIME`), and a later boundary
hands nothing from that page until the pointer's input is confirmed; the page's later
input follows at the boundary after confirmation. Stop and a prompt that opens the turn
again hand unconfirmed input over again, as they do input Escape dropped.

Claude Code waits for its tool-boundary hook before every model call, and nearly
every boundary has nothing to carry. So a boundary first reads each page's log, and
folds its pages only for input past a cursor (`new_input`), a status check coming
due or a line Leaf queued for the agent (`agent_queue`). This module imports the page
model only where a hook folds a page. An update the cursor has passed that its owner holds no usable
reference for (`delivery.unreferenced`) reaches the turn only where a hook folds
the pages:

- a boundary with new input or a queued line beside it;
- a boundary whose status check is due, every `STATUS_RENEWAL` and at a session's
  first boundary;
- Stop under plain `--print`, where no watch follows the turn;
- otherwise the prompt of the turn the watch wakes once this one ends.

A page at an older page protocol offers no input (`delivery.deliverable`), so an
empty boundary leaves its renewal to the next prompt or Stop hook
(`vendoring.renew_layer`).

Pi has the context once the hook returns, so its hook records the receipt with the
pickup. Claude Code reads it only once every hook of the event has exited, and
Escape before then drops a prompt with its context, though not a tool boundary's.
So a Claude Code hook leaves the receipt to the transcript's record of the model's
context, which every later hook reads first (`delivery.confirm_entered`). Until
then the handed input is not offered again. Once its turn reads ended, it may not
have reached the model, so it is input again (`delivery.deliverable`): Claude Code
submits a wake Escape interrupted again at once as a new prompt, and the watch
its turn's prompt started wakes for it (`hooks.cmd_watch`), or where none runs, as
after the turn that first claimed the page, the page's server nudges the session
(`wake.wake_interrupted`). The hook of the prompt that opens confirms what the
transcript shows before it reads the page, so it hands over again only what never
reached the model, and names an update the model did read and left unanswered as
owed.

A page at an older protocol is taken to this Leaf's before it is read
(`vendoring.renew_layer`), and the turn is told why that failed or which checks
index.html now fails. A page this Leaf cannot write, because its renewal failed
or a newer Leaf initialized it, offers no input (`delivery.deliverable`), so the hook
names the refusal and records no pickup there.

While the agent works, the page's status shows the line it last started. Each
`STATUS_RENEWAL`, a tool boundary (Claude Code's `PostToolBatch` or Codex's
`PostToolUse`) checks the session's pages and reminds the agent of any working
line that has stood that long to restate it, in new words where its work has
moved on (`status_reminders`). A restatement renews the line even where its
words stay, so while the agent runs tools a working status is never much more
than two intervals old. Checking on a clock rather than at each boundary keeps
Codex's tool hook, which runs after every call, from reading its pages each time
(`sessions.take_status_check`). Only a working status, at a tool boundary, is
reminded: a turn waiting
on the user or between turns runs none, and a closed or listening page shows no
line to renew. Whether the work has moved on is the agent's judgement; the hook only
says how long the line has stood. This was the user's choice over
Leaf reading the turn's liveness, or its current step, from the hooks itself.

The prompt hook and a tool boundary also carry the lines Leaf queued for the agent's
next step (`agent_queue.queued`), and take them off the queue once printed
(`agent_queue.heard`). Stop carries none: the turn-end check forks only after the turn
has ended.

A subagent's tool boundary carries nothing: Claude Code names the subagent in its
PostToolBatch's payload, which the hook skips (`hooks.worker_tool_batch`), so the
session's input reaches only its main thread, which passes a subagent what it needs.

A harness reads a hook's output only after the hook exits, and discards it if the
hook times out. So the hook records its handover only before `CONFIRM_WITHIN`, well
inside its timeout, and prints afterwards. It never waits for a lock past that
deadline, and a page whose lock is still held goes as a pointer. App Server turns
interrupted just after they start leave their updates Delivered.
"""

import json
import time
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path

from leaf.agents.agent_queue import heard, queued
from leaf.agents.delivery import (
    batch_data,
    confirmed_envelope,
    deliverable,
    delivery_pointer_xml,
    freeze_delivery,
    inline_context,
    pointer_context,
    reader_envelope,
    reads_reference,
    receive_held,
    record_pickup,
    reminded,
)
from leaf.base.findings import Finding
from leaf.base.harness import claim_harness
from leaf.base.harnesses.base import HOOK_TIMEOUT_S, Harness
from leaf.base.refusals import PageUnreadable, reading_page
from leaf.base.schema import ANSWER_INSTRUCTION
from leaf.base.service import is_preview
from leaf.base.sessions import (
    STATUS_RENEWAL,
    note_pointed,
    pointed_pages,
    session_lock_path,
    session_record,
    take_status_check,
)
from leaf.base.state import flocked
from leaf.log.interaction_log import note_pages
from leaf.records.transaction import PageTransaction, owned_pages


def status_reminders(plans: list["PagePlan"]) -> list[str]:
    """A line for each page whose working status has stood `STATUS_RENEWAL`. A
    page working with no line from the agent is reminded only while the agent
    owes it an update: the harness's word that the session is busy reaches every
    page the session holds, and an open to-do may be one the agent left for
    later while it works elsewhere."""
    now = datetime.now().astimezone()
    lines = []
    for plan in plans:
        activity = plan.state["activity"]
        if activity["state"] != "running" or not activity["ts"]:
            continue
        stood = now - datetime.fromisoformat(activity["ts"])
        if stood < STATUS_RENEWAL:
            continue
        minutes = int(stood / timedelta(minutes=1))
        source = activity["detail_source"]
        if source:
            lines.append(
                f"Leaf: your status on {plan.page} has read "
                f'"{activity["detail"]}" for {minutes} min. Restate it with '
                f'`leaf task status {plan.page} {source["item"]} running --text "<what you '
                'are doing now>"`, in new words if your work has moved on.'
            )
        elif activity["obligations"]:
            lines.append(
                f"Leaf: {plan.page} has shown no status line from you for {minutes} "
                f"min while you work on its updates. Say what you are doing with "
                f'`leaf task status {plan.page} <update id> running --text "<what you are '
                'doing>"`.'
            )
    return lines


def restart(obligations: list[dict], turn: str) -> str:
    """What to do about owed updates a start covers that no longer holds them, which
    hold the turn until it answers them or starts them again
    (`activity.turn_obligations`, `activity.start_holds`): named only for such updates,
    so an update nobody is at work on is never offered a start in place of its
    answer. A start the running `turn` wrote is left out: Stop holds the turn over
    one only where no work goes on to carry it, so the turn owes the answer."""
    items = list(
        dict.fromkeys(
            start["item"]
            for obligation in obligations
            for start in obligation["started_by"]
            if start.get("turn") not in (None, turn)
        )
    )
    if not items:
        return ""
    return (
        f"; your start on {', '.join(items)} lapsed: no background agent or command "
        "of yours carried it into this turn from the one that wrote it, or it "
        "predates the pickup of a newer update in its thread. Answer once that work "
        "is done, or, while it runs, "
        'start it again with `leaf task status <page> <id> running --text "<what is still '
        'running>"`'
    )


@dataclass(frozen=True)
class PagePlan:
    """A session-owned page read once under its transaction.

    The deliverable batch, response debt and watcher readiness come from one log,
    cursor, status and ownership snapshot. Planning never records a pickup. The
    caller selects which pending batches its transport can hand over.
    `unwritable` says why this Leaf may record no pickup there, or is None
    (`event_contracts.write_refusal`). `unready` is what renewing the page's layer
    before the reading left for the agent, or None (`vendoring.renew_layer`).
    `own_turn_holds` is whether a start of the running turn holds what it covers
    (`activity.turn_obligations`), read once so the pickup that records the
    reminder names what `owed` names.
    """

    page: Path
    claim: dict
    lifecycle: dict
    harness: Harness
    state: dict
    pending: list[dict]
    batch: dict | None
    owed: list[dict]
    due_todos: list[dict]
    acknowledged: list[dict]
    watched: bool
    preview: bool
    unwritable: Finding | None
    unready: Finding | None
    own_turn_holds: bool = True


def new_input(session_id: str) -> bool:
    """Whether a page the session holds has input a tool hook hands over: input past
    the page's cursor that no hook has handed into the open turn
    (`delivery.deliverable` without `received`), read from the page's log alone."""
    for page_dir in owned_pages(session_id):
        try:
            with reading_page(), PageTransaction(page_dir) as page:
                claim = page.active_claim
                if (
                    claim is not None
                    and claim["id"] == session_id
                    and deliverable(page, received=False)
                ):
                    return True
        except (FileNotFoundError, PageUnreadable):
            continue
    return False


def read_plans(
    session_id: str, deadline: float | None = None, stop: dict | None = None
) -> tuple[list[PagePlan], list[str]]:
    """Each page the session holds, read once (`PagePlan`), and a line for each it
    holds that this Leaf can't read (`refusals.PageUnreadable`), which the prompt
    hook names to the agent in its place: the page's protocol refusal where it has
    one, which names the repair, and otherwise the error the reading met. A page's
    renewal waits for another change to its server only until a hook's `deadline`
    (`vendoring.renew_held`). For a Stop hook's `stop` payload, an owed update a
    start of the ending turn covers is owed still where the page's harness says no
    work runs on past it (`activity.turn_obligations`)."""
    from leaf.agents.presence import read_work
    from leaf.pages.vendoring import renew_held
    from leaf.records.activity import (
        blocking_obligations,
        due_todos,
        turn_obligations,
    )
    from leaf.records.event_contracts import write_refusal

    plans = []
    unreadable = []
    for page_dir in owned_pages(session_id):
        try:
            unready = renew_held(page_dir, session_id, deadline=deadline)
        except FileNotFoundError:
            continue
        except PageUnreadable as refused:
            unreadable.append(unreadable_line(page_dir, refused))
            continue
        try:
            with reading_page(), PageTransaction(page_dir) as page:
                claim = page.active_claim
                harness = claim_harness(claim)
                if claim is None or claim["id"] != session_id or harness is None:
                    continue
                # The lifecycle is independently published. Its revision makes
                # a concurrent prompt/ending visible without holding a session
                # lock over a page projection or taking locks in reverse order.
                while True:
                    lifecycle = session_record(session_id)
                    work = read_work(page_dir, page.events)
                    state: dict = work.activity_state()
                    claim = page.active_claim
                    if session_record(session_id) == lifecycle:
                        break
                if claim is None or claim["id"] != session_id:
                    continue
                assert lifecycle is not None
                pending = deliverable(page, work)
                watched = harness.watcher_live(listening=state["listening"])
                # An owed update this owner holds no usable reference for, as when
                # another session received it before the page changed hands, is
                # deliverable again (`delivery.unreferenced`): input the hook hands
                # over or leaves to a later turn, not a debt to name. A reference
                # into a delivery an earlier Leaf wrote is no use to this one, which
                # cannot read it.
                redelivered = {event["id"] for event in pending}
                own_turn_holds = (
                    stop is None or harness.background_runs(stop) is not False
                )
                owed = [
                    {
                        **item,
                        "answer": {
                            key: value
                            for key, value in item["answer"].items()
                            if key != "ref"
                        },
                    }
                    if "ref" in item["answer"]
                    and not reads_reference(item["answer"]["ref"])
                    else item
                    for item in turn_obligations(state, own_turn_holds=own_turn_holds)
                    if item["input"] not in redelivered
                ]
                plans.append(
                    PagePlan(
                        page_dir,
                        claim,
                        lifecycle,
                        harness,
                        state,
                        pending,
                        batch_data(page_dir, page, pending, work=work)
                        if pending
                        else None,
                        owed,
                        due_todos(
                            state,
                            lambda item_id, since_seq: reminded(
                                page.events, item_id, since_seq=since_seq
                            ),
                        ),
                        [
                            item
                            for item in blocking_obligations(state)
                            if item["input"] not in redelivered
                        ],
                        watched,
                        is_preview(page_dir),
                        write_refusal(page_dir),
                        unready,
                        own_turn_holds,
                    )
                )
        except FileNotFoundError:
            continue
        except PageUnreadable as refused:
            cause = write_refusal(page_dir)
            unreadable.append(
                str(unready or cause) if cause else unreadable_line(page_dir, refused)
            )
    return plans, unreadable


def unreadable_line(page_dir: Path, refused: PageUnreadable) -> str:
    """What the agent is told of a page this Leaf can't read, and how to go on."""
    return (
        f"{page_dir}: {refused}. `leaf page events {page_dir}` still prints its log. "
        "If an earlier Leaf wrote the events this one can't read, write the page into "
        "a new directory, restating what its log leaves open, hand over that page's "
        "URL, and move this directory aside so the session stops holding it."
    )


def stop_continues(
    plans: list[PagePlan], handing: list[dict], *, repeated: bool, reminds: bool
) -> bool:
    """Continue for newly owed input, or first-report debt/watcher housekeeping.

    Repeated Stop ignores already reported housekeeping and response debt, but
    genuinely new input still enters the current turn and owes an answer.
    `handing` contains the complete pending batches this transport proposes to
    offer. Where a watch follows the turn (`reminds`), response debt ends the turn
    on its answer, and the watch wakes a turn of its own for the reminder
    (`session.left_owed`).
    """
    newly_owed = any(
        "answer" in event for batch in handing for event in batch["events"]
    )
    needs_attention = any(
        ((plan.owed or plan.due_todos) and not reminds)
        or plan.unready
        or (
            not plan.watched
            and (
                plan.pending
                or (plan.state["status"]["state"] != "closed" and not plan.preview)
            )
        )
        for plan in plans
    )
    return newly_owed or (needs_attention and not repeated)


def remedies(
    plans: list[PagePlan], handing: list[dict] | tuple[dict, ...] = ()
) -> list[tuple[str, str | None]]:
    """Format remedies from already-read facts, with harness wording at the edge."""
    from leaf.records.activity import unanswered

    handed = {
        (batch["page"], event["id"]) for batch in handing for event in batch["events"]
    }
    reasons = []
    for plan in plans:
        if plan.unready or plan.unwritable:
            reasons.append((str(plan.unready or plan.unwritable), None))
        # An owed update this output hands over is answered from that delivery.
        owed = [
            item for item in plan.owed if (str(plan.page), item["input"]) not in handed
        ]
        if owed:
            reasons.append(
                (
                    f"{plan.page}: {unanswered(owed, plan.page, 'acknowledged')}{restart(owed, plan.state['turn'])}.",
                    ANSWER_INSTRUCTION,
                )
            )
        if plan.due_todos:
            named = "; ".join(
                f"{todo['id']} ({todo['prompt']['text']})" for todo in plan.due_todos
            )
            count = len(plan.due_todos)
            reasons.append(
                (
                    f"{plan.page}: {count} active to-do{'s' if count != 1 else ''} "
                    f"({named}) not currently running. Start with "
                    f'`leaf task status {plan.page} <id> running --text "<what you are doing>"`, '
                    f"defer with `leaf task status {plan.page} <id> later`, "
                    f'hold with `leaf task status {plan.page} <id> on-hold --text "<what>"`, or end '
                    f'with `leaf task status {plan.page} <id> done|dropped --text "<detail>"`.',
                    None,
                )
            )
        if not plan.watched:
            pending = sum(
                (str(plan.page), event["id"]) not in handed for event in plan.pending
            )
            if pending:
                reasons.append(
                    (
                        f"{plan.page}: {pending} update{'s' if pending != 1 else ''} you haven't picked up. "
                        + plan.harness.input_unpicked(
                            plan.page, listening=plan.state["listening"]
                        ),
                        None,
                    )
                )
            elif plan.state["status"]["state"] != "closed" and not plan.preview:
                reasons.append(
                    (
                        f"{plan.page}: "
                        + plan.harness.nothing_listening(
                            plan.page, listening=plan.state["listening"]
                        ),
                        None,
                    )
                )
    return reasons


def pick_up_acknowledged(
    session_id: str,
    plans: list[PagePlan],
    *,
    handed: set[tuple[str, str]] | frozenset[tuple[str, str]] = frozenset(),
    lifecycle: dict | None = None,
) -> None:
    """Record a prompt's or Stop's entry of already-receipted debt and due active
    to-dos that `remedies()` actually names as a separate transition.

    A later receipt revalidates captured identities independently. This pickup
    likewise checks generation and turn after reacquiring the page transaction,
    against `lifecycle` when the caller has already advanced the session's
    revision (such as Codex's `offer_hook_delivery`), or `plan.lifecycle`.
    A page this Leaf may not write records none; `remedies` tells the turn why.
    Updates already being delivered in `handed`, or held by a start
    (`activity.in_hand`), are left out so no update gets a reminder it was not
    named for (`delivery.reminded`).
    """
    from leaf.agents.presence import read_work
    from leaf.records.activity import due_todos, turn_obligations

    for plan in plans:
        if (not plan.acknowledged and not plan.due_todos) or plan.unwritable:
            continue
        expected_lifecycle = lifecycle if lifecycle is not None else plan.lifecycle
        try:
            with (
                reading_page(),
                PageTransaction(plan.page) as page,
                flocked(session_lock_path(session_id)),
            ):
                if session_record(session_id) != expected_lifecycle:
                    continue
                claim = page.active_claim
                if not claim or (claim["id"], claim["generation"], claim["turn"]) != (
                    session_id,
                    plan.claim["generation"],
                    plan.claim["turn"],
                ):
                    continue
                work = read_work(plan.page, page.events)
                current = work.activity_state()
                still_owed = {
                    item["input"]
                    for item in turn_obligations(
                        current, own_turn_holds=plan.own_turn_holds
                    )
                }
                still_due = {todo["id"] for todo in due_todos(current)}
                by_id = {event["id"]: event for event in page.events}
                reminded_events = [
                    by_id[item["input"]]
                    for item in plan.acknowledged
                    if item["input"] in by_id
                    and item["input"] in still_owed
                    and (str(plan.page), item["input"]) not in handed
                ] + [
                    by_id[todo["id"]]
                    for todo in plan.due_todos
                    if todo["id"] in by_id and todo["id"] in still_due
                ]
                if reminded_events:
                    record_pickup(
                        page,
                        reminded_events,
                        phase="opened",
                        session=session_id,
                        turn=claim["turn"],
                        reminder=True,
                    )
        except (FileNotFoundError, PageUnreadable):
            continue


# How long after it starts a hook may still start its session's servers again
# (`reconnect.serve_again`), hand a delivery over inline and wait for the locks
# that record it; the hook itself takes about 0.4 s, and a server's start about a
# second. The other half of its timeout covers what this clock does not see: uv's
# start and the interpreter's imports before it, and the receipt's writes and exit
# after it.
CONFIRM_WITHIN = HOOK_TIMEOUT_S / 2


# The words that open what a turn owes, as a reminder of its own or after a delivery.
ATTENTION_OPENING = "Leaf needs attention:"


def _delivery_message(
    harness: Harness,
    event: str,
    sid: str,
    delivery: dict,
    trailing: list[str],
    *,
    expected: dict | None,
    deadline: float,
) -> str:
    """Choose the hook's delivery and record the offer in its pages. The candidate
    includes all trailing lines the cap applies to. Its size and the actual route
    belong to this attempt, even if the harness later drops the hook output."""
    batches = delivery["batches"]
    by_record = harness.delivery_receipt == "record"
    body = inline_context(
        reader_envelope(delivery) if by_record else confirmed_envelope(delivery)
    )
    candidate = "\n".join([body, *trailing])
    message = candidate
    reason = None
    omitted: list[str] = []
    if not harness.fits_hook_context(candidate):
        reason = "context_limit"
    elif not by_record:
        # An inline batch must be opened while the hook can still return.
        if time.monotonic() >= deadline:
            reason = "deadline"
        else:
            recorded = receive_held(
                delivery,
                sid,
                expected,
                deadline=deadline,
                confirm=harness.delivery_receipt == "on_return",
            )
            if not recorded:
                reason = "no_batches_opened"
            elif len(recorded) < len(batches):
                opened = {batch["page"] for batch in recorded}
                omitted = [
                    batch["page"] for batch in batches if batch["page"] not in opened
                ]
                message = "\n".join(
                    [
                        inline_context(
                            confirmed_envelope({**delivery, "batches": recorded})
                        ),
                        *trailing,
                    ]
                )
    if reason:
        if not by_record:
            assert expected is not None
            note_pointed(
                sid,
                expected["turn"],
                expected["turn_opened"],
                {batch["page"]: batch["through_seq"] for batch in batches},
                deadline=deadline,
            )
        message = "\n".join([pointer_context(delivery), *trailing])
    note_pages(
        (Path(batch["page"]) for batch in batches),
        {
            "type": "hook_delivery",
            "session": sid,
            "harness": harness.name,
            "hook": event,
            "delivery": delivery["id"],
            "turn": expected["turn"] if expected else None,
            "route": "pointer" if reason else "inline",
            "candidateBytes": len(candidate.encode()),
            "contextBytes": len(message.encode()),
            "limitBytes": harness.hook_context_bytes,
            **({"reason": reason} if reason else {}),
            **({"omittedPages": omitted} if omitted else {}),
        },
        wait=False,  # A busy trace cannot hold the hook past its deadline.
    )
    return message


def carry_turn(
    harness: Harness,
    event: str | None,
    sid: str,
    payload: dict,
    expected: dict | None,
    *,
    started: float,
    unserved: list[Finding],
) -> tuple[bool, dict | None]:
    """Compose this lifecycle's page input, obligations, and the pages a prompt
    could not serve again (`unserved`, `reconnect.serve_again`) into the one hook
    output its harness reads, across every hook delivery receipt mode
    (`Harness.delivery_receipt`).

    Returns `(ended, expected)`: whether Stop lets the turn end, and the
    session lifecycle revision `hooks` closes against (which a `"record"` offer
    may renew)."""
    deadline = started + CONFIRM_WITHIN
    if event == "PostToolUse":
        # Codex tool hook: renews turn and offers log-only new input without
        # folding the page model unless a status-line reminder is due.
        if harness.delivery_receipt != "record" or not payload.get("turn_id"):
            return False, expected
        from leaf.agents.codex import offer_hook_delivery

        offered, expected = offer_hook_delivery(sid, expected, received=False)
        renewals = (
            status_reminders(read_plans(sid, deadline)[0])
            if take_status_check(sid, deadline=deadline)
            else []
        )
        message = (
            _delivery_message(
                harness,
                event,
                sid,
                offered.payload,
                renewals,
                expected=expected,
                deadline=deadline,
            )
            if offered is not None
            else "\n".join(renewals)
        )
        if message:
            print(json.dumps(harness.hook_context(event, message)), flush=True)
        return False, expected
    # What Leaf queued since the agent last heard (`agent_queue.queued`), which the next
    # prompt or tool boundary carries.
    told = queued(sid) if event in {"UserPromptSubmit", "PostToolBatch"} else []
    due = event == "PostToolBatch" and take_status_check(sid, deadline=deadline)
    if event == "PostToolBatch" and not told and not due and not new_input(sid):
        return False, expected
    plans, unreadable = read_plans(sid, deadline, payload if event == "Stop" else None)
    if session_record(sid) != expected or any(
        plan.lifecycle != expected for plan in plans
    ):
        return False, expected
    turn_id = payload.get("turn_id")
    if turn_id and any(plan.claim["turn"] != turn_id for plan in plans):
        return False, expected
    watches = event == "Stop" and harness.watches_between_turns()
    # A watch between turns wakes a fresh turn for pending input and reminders,
    # so Stop lets the turn end on its answer; every other wake mode carries
    # pending input into the continuing turn.
    through = (
        pointed_pages(sid, expected["turn"], expected["turn_opened"])
        if event == "PostToolBatch" and expected
        else {}
    )
    if harness.delivery_receipt == "record":
        batches = (
            [plan.batch for plan in plans if plan.batch]
            if event == "Stop" and turn_id
            else []
        )
    elif event in {"UserPromptSubmit", "PostToolBatch"} or (
        event == "Stop" and not watches
    ):
        batches = [
            plan.batch
            for plan in plans
            if plan.batch
            and not any(
                item["seq"] <= through.get(str(plan.page), 0) for item in plan.pending
            )
        ]
    else:
        batches = []
    renewals = status_reminders(plans) if due else []
    if event == "PostToolBatch" and not batches and not renewals and not told:
        return False, expected
    offered = None
    if event == "Stop":
        repeated = bool(payload.get("stop_hook_active"))
        if not stop_continues(plans, batches, repeated=repeated, reminds=watches):
            return True, expected
        if harness.delivery_receipt == "record" and turn_id:
            from leaf.agents.codex import offer_hook_delivery

            offered, expected = offer_hook_delivery(sid, expected, received=True)
            if offered is None:
                if session_record(sid) != expected:
                    return False, expected
                # Nothing was offered from the delivery record; if pending
                # batches were the only reason Stop continued, let the turn end.
                if batches and not stop_continues(
                    plans, [], repeated=repeated, reminds=watches
                ):
                    return True, expected
                batches = []
            else:
                batches = offered.payload["batches"]
    # Record reminders only after Stop / `offer_hook_delivery` have committed to
    # emitting this turn's hook output, excluding items handed over as batches.
    if event == "UserPromptSubmit" or (event == "Stop" and not watches):
        handed = {
            (batch["page"], item["id"]) for batch in batches for item in batch["events"]
        }
        pick_up_acknowledged(sid, plans, handed=handed, lifecycle=expected)
    # A tool boundary carries only new input and a status line gone unrenewed;
    # response-debt and housekeeping reminders belong to prompt and Stop. It
    # neither reopens nor ends a turn.
    reminding = [] if event == "PostToolBatch" else plans
    reasons = [
        *((str(found), None) for found in unserved),
        *((line, None) for line in unreadable if event != "PostToolBatch"),
        *remedies(reminding, batches),
    ]
    # The message avoids "unattended": a page can be watched and still be owed
    # an answer, and the runtime spends that word on a different fact — a page
    # served to nobody at all.
    # Each page's own line, then one copy of each protocol they share, so pages
    # owing the same thing carry one copy of its instruction into the turn.
    protocols = list(dict.fromkeys(protocol for _, protocol in reasons if protocol))
    attention = (
        [
            ATTENTION_OPENING,
            *(f"- {line}" for line, _ in reasons),
            *(f"\n{protocol}" for protocol in protocols),
        ]
        if reasons
        else []
    )
    reminders = list(
        dict.fromkeys(
            item["answer"]["ref"].partition(":")[0]
            for plan in reminding
            for item in plan.owed
            if "ref" in item["answer"]
        )
    )
    if reminders:
        attention.extend(
            [
                "Read these unanswered updates and their exact answer references "
                "(run `leaf delivery read <id>` for each and follow any `next` "
                "command):",
                *(f"\n{delivery_pointer_xml(identity)}" for identity in reminders),
            ]
        )
    attention = [*attention, *renewals, *told]
    if batches:
        assert event is not None
        message = _delivery_message(
            harness,
            event,
            sid,
            offered.payload if offered is not None else freeze_delivery(batches),
            attention,
            expected=expected,
            deadline=deadline,
        )
    else:
        message = "\n".join(attention)
    if message:
        assert event is not None
        print(json.dumps(harness.hook_context(event, message)), flush=True)
        heard(sid, told)
    return False, expected
