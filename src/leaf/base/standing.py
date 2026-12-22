"""Where a piece of work stands: the one vocabulary every record and surface reads.

Work has two sides. A question is on the user: what a widget or an agent's message asks
them (`questions`). A task is on the agent: what an update the user handed over opened,
or what the agent opened itself (`tasks`). Every question and task, every update's
delivery (`workflows`), every plan step, and each thread say where they stand in the
same fields, and no surface reads another vocabulary for them:

- `next_actor`: whose turn it is, `user` or `agent`, or None once nobody owes one.
- `state`: `waiting` on that actor; `running` while the agent is observed at work on
  it (including waiting on the user in its own window, `terminal`); `stalled` while it
  is owed and nothing is moving it; `later` when deferred; `on_hold` when waiting
  externally; `ended` once it has ended. The page, which never ends, reads `idle` while
  no current work is owed (including pages with only `later` own tasks, `activity`).
- `reason`: what the state alone leaves out. Under `running`: `terminal`, the agent's
  turn waits on the user in its own window. Under `waiting`: `terminal`, an update that
  turn has not started waits behind the same window; `handed_back`, the harness
  gave up on it and handed it back. Under `stalled`: `stopped`, the turn that had it
  was seen to end before answering; `quiet`, nothing has renewed it within the working
  grace, so nobody can say whether it moves; `undelivered`, no turn has taken it in
  past the pickup grace.
- `outcome`: how an `ended` one ended, `done`, `failed` or `dropped`.
- `taken_in`, on an update and its delivery: whether a turn of the agent's has taken it
  in.
  It is the agent's side of what a thread's `unread` is for the user.

The log decides `next_actor`, durable open states (`waiting`, `later`, `on_hold`),
`ended` and `outcome`, so a reading made without the claim (`work_reading.WorkReading`,
which admission reads) says only those. `activity` adds what the claim, the turn and
the harness say, and is the one producer of `running` and `stalled`.

A start (`tasks`) is the agent's word that it has an item in hand, which stands until it
says otherwise (`activity.start_holds`). Work that outlives the turn that started it, a
worker, a background command or a wait on CI, has no record of its own: the item it
carries reads `running` for as long as the start stands, and `stalled` with reason
`stopped` once the session that wrote it ends or another takes the page, or `quiet`
where a start by a session that doesn't hold the page goes unrenewed.

A place that holds several records reads the one `leading` picks: the user's move
ahead of the agent's, then by `strength`. The page reads its own compact headline
(`running`, `stalled`, `waiting`, or `idle`) beside `presence` and `intervention`
(`activity.py`), rather than carrying `next_actor` or `outcome`.

Record surfaces word these fields and nothing else (`records/thread/workflow.js`), and
the page status words the page's compact activity reading (`state/activity-words.js`),
so a difference a surface wants to show is either one of those fields or the agent's
own line. The words on screen are more than the six states: a reason has its own, such
as Stopped or Gone quiet.
"""

_STATE_RANK = {
    "ended": 0,
    "later": 1,
    "on_hold": 1,
    "waiting": 2,
    "stalled": 3,
    "running": 4,
}
# What only a nudge from the user moves: an update's task no turn is left to answer.
STRANDED = frozenset({"stopped", "undelivered"})


# The sources that open a task; any other source asks a question.
TASK_SOURCES = frozenset({"update", "task"})


def is_task(record: dict) -> bool:
    """Whether a record is a task, on the agent's side, rather than a question."""
    return record["source"]["kind"] in TASK_SOURCES


def on(actor: str | None) -> dict:
    """The standing of something open on `actor`, before anyone is seen at work on it."""
    return {"next_actor": actor, "state": "waiting", "reason": None, "outcome": None}


def ended(outcome: str) -> dict:
    """The standing of something that ended with `outcome`."""
    return {"next_actor": None, "state": "ended", "reason": None, "outcome": outcome}


def is_open(record: dict) -> bool:
    return record["state"] != "ended"


def event_reference(event: dict | None) -> dict | None:
    """The admitted event that supplied an answer; authored state has none."""
    if event is None:
        return None
    return {
        key: event[key] for key in ("id", "kind", "seq", "ts", "author") if key in event
    }


def collection(records: list[dict]) -> dict:
    """Select records from an inventory without deciding membership again."""
    return {
        "all": records,
        "user": [record for record in records if record["next_actor"] == "user"],
        "unanswered": [record for record in records if is_open(record)],
    }


def answered(record: dict) -> bool:
    """Whether the answer its source takes stands on a record: the user's own answer to
    a question, or the reply to an update's task. The end the agent recorded on
    its own task is no such answer. Every served record carries the
    result as `answered` (`served_state.browser`), so the browser and packages read it
    rather than repeat the rule."""
    return (
        record["state"] == "ended"
        and record["outcome"] == "done"
        and record["end"] is None
    )


def strength(standing: dict) -> tuple:
    """How strongly one standing speaks among several of the same actor's: work under
    way ahead of work that stopped, ahead of what waits, and of those the one a turn
    has taken in."""
    return (_STATE_RANK[standing["state"]], bool(standing.get("taken_in")))


def leading(records: list[dict]) -> dict | None:
    """The open record that speaks for a place holding `records`, or None: a question
    on the user, then a task handed back to them, then what the agent owes, an
    update's task ahead of the agent's own and a task ahead of a question the agent
    holds, the strongest first and then the newest."""
    return max(
        (record for record in records if record["next_actor"] is not None),
        key=lambda record: (
            record["next_actor"] == "user",
            not is_task(record)
            if record["next_actor"] == "user"
            else record["source"]["kind"] == "update",
            is_task(record),
            strength(record),
            record.get("seq", 0),
        ),
        default=None,
    )
