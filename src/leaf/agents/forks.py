"""The line fork: a fork of a Claude Code session's conversation that writes the agent's
one-line progress message in a thread as soon as the user writes there. The session's
own answer can take tens of seconds, and a fork, which resends the session's last
request with one more message (`$.model.fork`), answers in a few. Only Claude Code
sessions have one, made by Leaf's hooks module (`hooks/claude-code.ts`). The Forks tab
of `docs/internals.html` draws the design, and `notes/fork-replies.md` holds the
measurements.

A round is the user's messages and rewrites in one thread that the agent owes an answer.
It awaits a line until the agent has said something after the oldest of them
(`events.unlined`). A message that joins a round before its line goes in gets a line
fork of its own, asked about the whole round. One that joins later gets none, since the
agent has already spoken in the thread.

- The session's pages follower lists a report for each round that awaits a line
  (`look`), named by the round's newest message, and the module runs each id once. One
  follower lists at a time (`leases.take_lane`). So each message gets at most one line
  fork, asked for when it becomes its round's newest, even when a module reload starts
  another follower. A round older than the follower's first look at the page gets none,
  and still reaches the session as any input does.
- Leaf posts the line as the agent's progress message (`_line`). It checks under the
  lock the append takes that the round is still the one the fork was asked about, so a
  line is never posted after the session's own words, and never speaks for a message the
  fork didn't see. A line that fails the check is dropped.
- While the line shows, the waiting messages show as **On it** (`work_state.lined`), as
  the maintainer chose. The line starts no work on them (`thread.OwedOnly`), so the
  session is still nudged about messages it hasn't picked up.
- The page's diagnostics record each question asked (`fork_asked`) and what came of it
  (`fork_outcome`), so a fork that never answers shows. `leaf-dev logs timeline` shows
  them beside the session's transcript.

Other forks can run at the same moment, each with an answer of its own, so none delays
the line. The summary fork is one (`summary_fork`). A new one needs a module, a call in
`ask` that says when it is due and gives its prompt, and a `kind` in `hooks.cmd_fork`.

The maintainer made these choices:

- The fork posts progress and never the answer, because it can call no tools.
- The main session decides who does the work of each message. A line fork could advise
  it, but the session knows its own work better than a fork reading a snapshot. Leaf
  could also spawn a fork to answer (`$.agent.spawn`), which would answer sooner. Leaf
  would then have to choose the messages it gives that fork, and to tell the session
  what the fork did, since Claude Code reports nothing of an agent a plugin spawned.
- The session gets each message at once rather than after the line. The session
  sometimes speaks first, and the line is then dropped. Holding the message back would
  need a holder for each thread, a time limit and a wake, only to fix the order of the
  two.
- The prompt carries the whole thread, where a delivery to the session cuts a long one
  (`thread_context.SHOWN`), because the fork can't read the rest and the conversation it
  inherits may have lost it to a compaction.

`leaf-dev eval run 'line-fork*' --harness claude-code --base` scores a change to the
prompt (`dev/leaf_dev/fork_eval.py`).
"""

import json
from pathlib import Path

from leaf.agents import summary_fork
from leaf.agents.delivery import DeliveryRefused, batch_data
from leaf.agents.instructions import WORDS, light_fork, read_answer, run_facts
from leaf.agents.presence import read_work
from leaf.agents.thread import OwedOnly, post_reply
from leaf.base.findings import Rejected
from leaf.base.json_block import json_block
from leaf.base.machine import own_model_calls
from leaf.base.refusals import Refused
from leaf.base.state import page_key
from leaf.log.events import unanswered_updates, unlined
from leaf.log.observation_log import note
from leaf.log.thread_context import active_threads
from leaf.records.transaction import PageTransaction

# The words that open the line fork's question, which the transcript carries.
LINE_OPENING = "<leaf-line-fork>"

# What a line fork answers (`line_prompt`): the agent's progress message, which Leaf posts
# (`route`).
ANSWER = {
    "type": "object",
    "properties": {
        "line": WORDS,
    },
    "required": ["line"],
    "additionalProperties": False,
}


def _round(basis: dict) -> str:
    """The round `basis` names, by its page and newest turn, which no other round of
    the session's shares."""
    return f"{page_key(Path(basis['page']))}:{basis['inputs'][-1]}"


def listed(page_dir: Path, thread: str, waiting: list[dict]) -> dict:
    """The instruction the pages follower lists for the round `waiting` of `thread`:
    a report, whose answer is its line fork and the forks beside it (`step`). Its id
    names the round by its newest turn, so a turn that joins the round lists it
    again."""
    basis = {
        "page": str(page_dir),
        "thread": thread,
        "inputs": [turn["id"] for turn in waiting],
    }
    return {
        "id": f"line:{_round(basis)}",
        "do": "report",
        "basis": {"kind": "line", "thread": basis},
    }


def look(session_id: str, page_dir: Path, after: int | None) -> tuple[list[dict], int]:
    """The reports the pages follower lists for the page while the session holds it
    (`listed`), and the `after` to pass on the next look. There is one for each round
    that awaited a line when its newest turn arrived (`unlined`), where that turn came
    after the seq `after`. A round stays listed once the agent speaks in it, since
    the other forks for that moment are still due (`ask`) and a delivery leaves their
    work to them. A follower's first look passes None and gets the log's last seq, so
    it lists no round older than itself."""
    with PageTransaction(page_dir) as page:
        if after is None:
            return [], page.events[-1]["seq"] if page.events else 0
        claim = page.active_claim
        if claim is None or claim["id"] != session_id:
            return [], after
        threads = active_threads(page.page_dir, page.events)
    reports = []
    for thread, held in threads.items():
        owed = unanswered_updates(held)
        if (
            owed
            and owed[-1]["seq"] > after
            and (waiting := unlined(held, through=owed[-1]["seq"]))
        ):
            reports.append(listed(page_dir, thread, waiting))
    return reports, after


def _awaits_line(page: PageTransaction, basis: dict) -> bool:
    """Whether the round `basis` names still awaits its line on `page`: its thread's
    waiting turns are the ones its line fork was asked about, and the agent has said
    nothing in the thread since the oldest of them (`unlined`)."""
    thread = active_threads(page.page_dir, page.events).get(basis["thread"])
    return thread is not None and [turn["id"] for turn in unlined(thread)] == list(
        basis["inputs"]
    )


def step(session_id: str, payload: dict) -> dict | None:
    """Leaf's answer to each report the module makes for a round (`hooks.cmd_fork`).
    The first, which the follower listed, is answered with the forks to make (`ask`).
    The second carries the line fork's answer, or why there is none, which `route`
    posts or records."""
    basis = payload["basis"]
    thread = basis["thread"]
    if payload["do"] == "report" and "failed" not in payload:
        forks = ask(session_id, thread, payload.get("running") or [])
        return {"do": forks} if forks else None
    outcome = route(
        session_id,
        thread,
        answer=payload.get("answer"),
        failed=payload.get("failed"),
        # The calls the line fork's prompt named. A report whose step failed before the
        # fork was made has none in its basis.
        running=basis["running"]
        if "running" in basis
        else payload.get("running") or [],
        run=run_facts(payload),
    )
    log = f"the line fork for thread {thread['thread']}: {outcome['outcome']}"
    return {**outcome, "log": log}


def ask(session_id: str, basis: dict, running: list[dict]) -> list[dict]:
    """The forks to make for the round `basis` names (`instructions.light_fork`): the
    line fork while the round still awaits its line (`_awaits_line`), and the summary
    fork where one is due. The summary fork is due even once the agent has spoken in
    the thread, since the round's delivery left the summary to it. There are none
    where the page is no longer the session's, where the thread owes no reply, or
    where the user turned Leaf's own calls off (`machine.own_model_calls`)."""
    if not own_model_calls():
        return []
    page_dir = Path(basis["page"])
    try:
        with PageTransaction(page_dir) as page:
            claim = page.active_claim
            if claim is None or claim["id"] != session_id:
                return []
            awaits = _awaits_line(page, basis)
            data = _thread_data(page, basis)
            summary = summary_fork.due(page, basis) if data else None
    except FileNotFoundError:
        return []
    if data is None or not (awaits or summary):
        return []
    # Rendered once, for whichever prompts are due.
    whole = thread_json(data)
    named = _round(basis)
    beside = (
        [light_fork(f"summary:{named}", summary_fork.prompt(whole, summary), summary)]
        if summary
        else []
    )
    if not awaits:
        return beside
    note(
        page_dir,
        {
            "type": "fork_asked",
            "session": session_id,
            "thread": basis["thread"],
            "inputs": basis["inputs"],
            "running": [call["tool"] for call in running],
        },
    )
    forked = {"kind": "line", "thread": basis, "running": running}
    return [light_fork(f"fork:{named}", line_prompt(whole, running), forked), *beside]


def _thread_data(page: PageTransaction, basis: dict) -> dict | None:
    """The round's messages as Leaf delivers them (`delivery.batch_data`), with the
    whole thread, or None where the thread owes no reply."""
    work = read_work(page.page_dir, page.events)
    if work.reply_owed(basis["thread"]) is None:
        return None
    by_id = {event["id"]: event for event in page.events}
    return batch_data(
        page.page_dir,
        page,
        [by_id[i] for i in basis["inputs"]],
        work=work,
        whole=True,
    )


def thread_json(data: dict) -> str:
    """The whole thread as the forks' prompts show it, from what `_thread_data`
    read."""
    return json_block(
        {
            "page": data["page"],
            "threads": data["threads"],
            "events": [
                {key: value for key, value in event.items() if key != "answer"}
                for event in data["events"]
            ],
        }
    )


def _running_line(running: list[dict]) -> str:
    if not running:
        return (
            "The conversation above ends where the session last sent it to the model."
        )
    calls = "; ".join(
        call["tool"]
        + "".join(
            f" {name}: {json.dumps(value, ensure_ascii=False)}"
            for name, value in call.get("input", {}).items()
        )
        for call in running
    )
    return (
        "The session is running a tool now, which the conversation above doesn't "
        f"show, and whose result you can't see: {calls}."
    )


def line_prompt(thread: str, running: list[dict]) -> str:
    """The line fork's one message: what it is for, the whole thread (`thread_json`),
    and the tool calls the session is running, which the fork can't see because the
    request it resends predates them."""
    return f"""{LINE_OPENING}
This message comes from Leaf, not the user. The user just wrote in a thread on a Leaf page this session holds. You are a fork of the session, and Leaf asks you for the one-line progress message it posts in the thread at once, saying what the agent will do about the message.

Every tool call is denied here, so don't call tools, and reply straight away without thinking it over.

{_running_line(running)} The whole thread, as Leaf delivers it; "events" are the user's messages, oldest first:

{thread}

The line stands in the thread as the agent's until the agent's answer replaces it. Write what the agent will do about the message, in a few of the user's words, as the agent would before starting ("reading the reconnect traces"; "recording your choice and making that change"). Leave the answer out of the line, even where the conversation above holds it.

Reply with this JSON alone: {{"line": "<the line>"}}
</leaf-line-fork>"""


def route(
    session_id: str,
    basis: dict,
    *,
    answer: str | None,
    failed: str | None,
    running: list[dict] | None = None,
    run: dict | None = None,
) -> dict:
    """Post the line fork's answer as the agent's progress message on the round
    `basis` names (`_line`), or say why there is none: the fork failed, for the reason
    `failed` gives, or its answer doesn't fit `ANSWER`. The page's diagnostics record
    the outcome with the fork's usage and time (`run`)."""
    read = None
    if answer is not None:
        try:
            read = read_answer(answer, ANSWER)
        except Refused as error:
            failed = str(error)
    outcome = (
        {"outcome": "failed", "why": f"the fork failed: {failed or 'no answer'}"}
        if read is None
        else _line(session_id, basis, read["line"].strip())
    )
    _record(
        session_id,
        basis,
        {
            **outcome,
            "running": running or [],
            **(run or {}),
        },
    )
    return outcome


def _record(session_id: str, basis: dict, outcome: dict) -> None:
    """Note what came of a round's line fork in its page's diagnostics."""
    note(
        Path(basis["page"]),
        {
            "type": "fork_outcome",
            "session": session_id,
            "thread": basis["thread"],
            "inputs": basis["inputs"],
            **outcome,
        },
    )


def _line(session_id: str, basis: dict, text: str) -> dict:
    """Post `text` as the agent's progress message on the round `basis` names, while
    it still awaits one (`_awaits_line`, asked as the line is appended):
    `{"outcome": "posted", "text", "line"}` with the posted message's id, or why Leaf
    posted nothing."""
    try:
        with PageTransaction(Path(basis["page"])) as page:
            owed = read_work(page.page_dir, page.events).reply_owed(basis["thread"])
        record = (
            post_reply(
                Path(basis["page"]),
                {"responds": owed["responds"]},
                text,
                settlement=OwedOnly(fence=lambda page: _awaits_line(page, basis)),
                claimed_session=session_id,
                ephemeral=True,
            )
            if owed is not None
            else None
        )
    except (FileNotFoundError, DeliveryRefused) as error:
        return {"outcome": "dropped", "why": str(error), "text": text}
    except (Rejected, Refused) as error:
        why = f"the message was refused: {error}"
        return {"outcome": "refused", "why": why, "text": text}
    if record is None:
        why = "the agent spoke in the thread, or a turn joined its round, first"
        return {"outcome": "dropped", "why": why, "text": text}
    return {"outcome": "posted", "text": text, "line": record["id"]}
