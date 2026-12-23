"""The summary fork: a fork of a Claude Code session's conversation that summarizes the
earlier part of a long thread, posted as the agent's own summary. `forks.ask` makes it
beside the line fork, when the user writes in a thread with a range worth summarizing
(`thread_context.summary_hint`).

The maintainer made these choices:

- A fork writes the summary, because the turn that answers the user often skips it.
- The fork is made as the user writes, not at the turn's end. The thread is changing
  then anyway, and the summary usually lands before the answer. At the turn's end it
  would land while the user reads that answer, and be dropped if they replied.
- The fork picks the range, by the guidance the agent follows (`RANGE`), and may fold
  nothing (`skills/leaf/SOUL.md`, "Let the agent decide"). Leaf's range is a suggestion.
  Always taking it would let a cutoff on the thread's length decide what the user reads
  in full, and would fold the opening message of every long thread.

This fork and the line fork stay separate because a fork's answer arrives whole, so one
fork writing both would hold back the progress message while it wrote the summary.

Leaf asks one writer at a time. A delivery to the session leaves the suggestion out
where this fork has it (`thread_context.batch_threads`), and Leaf hands it to the session
if the fork fails or gives a range Leaf can't accept (`_handed`). Sometimes neither is
asked, as where the report that would run `forks.ask` fails. The thread's next round then
carries the suggestion again.
"""

from pathlib import Path

from leaf.agents.agent_queue import queue
from leaf.agents.instructions import WORDS, guidance, read_answer, run_facts
from leaf.agents.thread import cmd_summarize
from leaf.base.refusals import Refused
from leaf.log.events import active_summaries, spoken_messages
from leaf.log.observation_log import note
from leaf.log.thread_context import active_threads, summary_hint
from leaf.records.transaction import PageTransaction

OPENING = "<leaf-summary-fork>"

# The agent's guidance for what a summary folds and what it holds.
RANGE = ("threads.md", "Fold what compresses most")
GUIDANCE = ("threads.md", "A summary is what the user reads")

ANSWER = {
    "anyOf": [
        {
            "type": "object",
            "properties": {
                "from": {"type": "string", "minLength": 1},
                "through": {"type": "string", "minLength": 1},
                "text": WORDS,
            },
            "required": ["from", "through", "text"],
            "additionalProperties": False,
        },
        {
            "type": "object",
            "properties": {"fold": {"const": False}},
            "required": ["fold"],
            "additionalProperties": False,
        },
    ]
}


def due(page: PageTransaction, basis: dict) -> dict | None:
    """The basis of the summary fork for the round `basis` names, or None where Leaf
    suggests no range. Its `kind` sends the fork's report to `take_answer`
    (`hooks.cmd_fork`)."""
    threads = active_threads(page.page_dir, page.events)
    thread = threads.get(basis["thread"])
    if thread is None:
        return None
    summaries = active_summaries(page.events, threads)[basis["thread"]]
    hint = summary_hint(thread, summaries)
    if hint is None:
        return None
    return {
        "kind": "summary",
        "page": basis["page"],
        "thread": basis["thread"],
        "from": hint["from"],
        "through": hint["through"],
        "inputs": basis["inputs"],
        "seq": page.events[-1]["seq"],
    }


def prompt(thread: str, hint: dict) -> str:
    """The fork's one message. `thread` holds the original messages that any earlier
    summary covers (`forks.thread_json`), since a new summary over them replaces that
    one."""
    folds, holds = (
        "\n".join(f"> {line}" if line else ">" for line in paragraph.splitlines())
        for paragraph in guidance((RANGE, GUIDANCE))
    )
    return f"""{OPENING}
This message comes from Leaf, not the user. The user just wrote in a long thread on a Leaf page this session holds, and the main session is answering them. You are a fork of the session, made meanwhile to summarize an earlier stretch of the discussion as the session would. Every tool call is denied here, so don't call tools.

The whole thread, as Leaf delivers it but with every message; "events" are the user's newest messages, which the main session answers:

{thread}

Leaf suggests folding the messages from {hint["from"]} through {hint["through"]}. Choose the range yourself, as the session's guidance has it:
{folds}

The range runs forward from one spoken message of the thread through another and ends before the user's newest messages in "events"; Leaf takes no other. Leaf posts your summary as the session's own: the thread shows it in place of the range, and the originals stay available to unfold. It answers nothing; the main session answers the newest messages. Write it as the session's guidance has it:
{holds}

Reply with this JSON alone: {{"from": "<the range's first message id>", "through": "<its last message id>", "text": "<the summary's Markdown>"}}, or {{"fold": false}} where nothing in the thread compresses without losing wording the current exchange still turns on.
</leaf-summary-fork>"""


def take_answer(session_id: str, payload: dict) -> dict:
    """Act on the module's report of the fork (`hooks.cmd_fork`), and note the outcome in
    the page's diagnostics:

    - `summarized`: Leaf posted the summary as the agent's and told the agent.
    - `declined`: the fork folded nothing.
    - `dropped`: the page is no longer the session's, the thread is gone, or a newer
      summary covers some of the range (`_fence`).
    - `failed`: the fork failed, its answer doesn't fit `ANSWER`, or Leaf refused its
      range or text. The agent hears the range Leaf suggested (`_handed`)."""
    basis = payload["basis"]
    answer, failed = payload.get("answer"), payload.get("failed")
    page_dir = Path(basis["page"])
    outcome: dict
    chosen: dict = {}
    record = None
    try:
        if answer is None:
            raise Refused(failed or "no answer")
        chosen = read_answer(answer, ANSWER)
        if "fold" not in chosen:
            chosen["text"] = chosen["text"].strip()
            record = cmd_summarize(
                page_dir,
                chosen["from"],
                chosen["through"],
                chosen["text"],
                fence=lambda page: _fence(page, session_id, basis, chosen),
            )
    except (Refused, FileNotFoundError) as error:
        outcome = {"outcome": "failed", "why": str(error)}
        queue(session_id, [_handed(page_dir, basis, str(error))])
    else:
        if "fold" in chosen:
            outcome = {"outcome": "declined"}
        elif record is None:
            outcome = {"outcome": "dropped"}
        else:
            queue(session_id, [_told(page_dir, record)])
            outcome = {"outcome": "summarized", "summary": record["id"]}
    note(
        page_dir,
        {
            "type": "summary_fork",
            "session": session_id,
            "thread": basis["thread"],
            "suggested": {"from": basis["from"], "through": basis["through"]},
            **{key: chosen[key] for key in ("from", "through") if key in chosen},
            **outcome,
            **run_facts(payload),
        },
    )
    log = f"the summary fork for thread {basis['thread']}: {outcome['outcome']}"
    return {**outcome, "log": log}


def _fence(page: PageTransaction, session_id: str, basis: dict, chosen: dict) -> bool:
    """Whether the fork may still write its summary `chosen`: the page still belongs to
    the session, and no summary overlapping its range has arrived since the fork
    started. Refuses a range that doesn't run forward over spoken messages and end
    before the newest inputs still in the thread."""
    claim = page.active_claim
    if claim is None or claim["id"] != session_id:
        return False
    thread = active_threads(page.page_dir, page.events).get(basis["thread"])
    if thread is None:
        return False
    positions = {m["id"]: i for i, m in enumerate(thread["msgs"])}
    at = {m["id"]: positions[m["id"]] for m in spoken_messages(thread)}
    start, end = at.get(chosen["from"]), at.get(chosen["through"])
    newest = min((at[i] for i in basis["inputs"] if i in at), default=len(positions))
    if start is None or end is None or not start <= end < newest:
        raise Refused(
            f"its range, {chosen['from']} through {chosen['through']}, isn't spoken "
            "messages of the thread in order, ending before the user's newest"
        )
    # A summary written since the fork started blocks it over the range that summary
    # first covered, even if the agent has narrowed it since.
    return not any(
        event["seq"] > basis["seq"]
        and event["kind"] == "summary"
        and event["thread"] == basis["thread"]
        and positions.get(event["from"], len(positions)) <= end
        and positions.get(event["through"], -1) >= start
        for event in page.events
    )


def _told(page_dir: Path, record: dict) -> str:
    quoted = "\n".join(f"> {line}" for line in record["text"].splitlines())
    return (
        f"Leaf summarized the earlier discussion in thread {record['thread']} on "
        f"{page_dir} for you, as your summary {record['id']} of {record['from']} "
        f"through {record['through']}:\n{quoted}\nIt is yours like any summary you "
        "write: to change it, summarize that range again with `leaf thread "
        "summarize`."
    )


def _handed(page_dir: Path, basis: dict, why: str) -> str:
    return (
        f"Leaf's fork couldn't summarize the earlier discussion in thread "
        f"{basis['thread']} on {page_dir} ({why}). Summarize it as you would for a "
        f"delivery's `summary_hint` of {basis['from']} through {basis['through']}."
    )
