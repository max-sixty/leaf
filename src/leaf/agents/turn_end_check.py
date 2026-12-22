"""The turn-end check: a fork of the agent's conversation, made as each of its turns
ends, that compares the pages the session holds with the conversation. Late in a long
session an agent leaves decisions for the user only in its chat replies, and its pages
go out of date. Rewording the skill doesn't reliably change that, so Leaf asks a fork,
which has read everything the agent said. The maintainer chose this over a digest of the
final reply and over an advisor that prompts the agent. The check is experimental and
runs only in Claude Code.

One check runs like this, each step an instruction that Claude Code's hooks module
carries (`instructions.py`):

- `turn_ended` asks for the fork. Its question (`fork_prompt`) holds the check's rules
  (`turn-end-check.md`), the agent's own guidance on what goes On Me (`GUIDANCE`) and
  what each page shows (`page_facts`).
- `checked` reads the answer. It has asks, which the agent left to the user and no On Me
  item holds, and findings of the kinds in `FOUND`.
- Where there are asks, a completion writes their threads from the fork's notes
  (`writer`), and `written` takes them.
- `apply_answer` posts each ask as the agent's own thread (`_ask`), fixes or repairs
  each stale passage (`page_repair.py`), and queues a line for the agent about each of
  these and each other finding (`agent_queue.py`).
- `repaired` takes the end of a repair fork.

Leaf posts and repairs only while no turn has opened since the fork read the
conversation (`basis`), since whoever opened one has the newer reading. A finding still
reaches the agent then, naming the turn it came from.

The maintainer set the check's limits:

- It looks after the agent's records and does none of the user's work. Leaf writes only
  what the fork's answer settles, and passes the rest to the agent. It never opens a
  task on the agent's list, which holds work the user wants done.
- The user never meets it. What it writes is the agent's, with no mark such as "added by
  Leaf", and the agent hears of each record so that it can change or withdraw it. The
  one exception is the repair fork, whose row shows under the prompt. It starts only in
  the permission modes that keep its calls from asking the user (`UNASKED_MODES` in
  `hooks/claude-code.ts`), and in any other the agent gets each stale passage as a
  finding.
- It answers from the conversation and the page facts alone, so ask it only what those
  settle. What the page state settles by itself, such as input not yet delivered, is for
  code to report.

They also made these choices:

- The fork judges asks by the guidance the agent follows, rather than by rules of its
  own, so a change to that guidance changes both.
- The fork gives notes, and a completion that sees only the notes writes the thread. A
  fork made late in a session writes as the session's replies do, even with the guidance
  in its prompt. The completion follows the agent's guidance on threads (`WRITING`).
- An ask is always a thread, never a task on the user, so that they answer it where it
  is asked.
- An ask that repeats an earlier question goes to that question's thread, under its id
  (`thread.ask_again`). So the fork is shown the questions that have ended and those
  waiting on the agent, besides the On Me list. Without them it opens a second thread on
  the same subject. An ask whose title matches an old one's is still posted, since
  dropping it could silently lose a new question.
- For a thread the user would misread (`overtaken`), the fork says what is misread, and
  the agent chooses whether to edit, reply or fold. When the fork named the remedy
  instead, the agent folded away the reply that its open question rested on. The line
  quotes the agent's guidance for the choice, which compaction has often dropped by
  then.
- A new kind of finding is kept only if replays show that it catches the turns it is
  for, stays quiet on ordinary ones, and doesn't slow the fork. Left out so far: stale
  status lines, missed page steps, whether the agent followed its instructions (mostly
  noise), and a page section that reports a finding without the evidence behind it
  (which misses the case it is for and fires on others).

Each page records its part of the check in its diagnostics, as `turn_end_check` and
`page_repair` observations. Claude Code keeps no copy of a fork's exchange, so these are
what a later replay scores.

`leaf-dev eval run 'turn-end-check*' --harness claude-code --base` scores a change to
what the fork is asked or how Leaf takes its answer (`dev/leaf_dev/fork_eval.py`).
"""

from collections import Counter
from pathlib import Path

from leaf.agents import agent_queue, instructions, page_repair
from leaf.base.sessions import session_lock_path, session_record
from leaf.base.state import flocked
from leaf.source.passages import collapse

# What the fork is asked, kept beside this module rather than in the shipped skill.
REFERENCE = Path(__file__).with_name("turn-end-check.md")
# The agent's guidance that the fork judges asks by, each a paragraph named by its
# reference and its opening words: what goes On Me, and which action asks for permission
# and which is a step.
GUIDANCE = (
    ("conversation-loop.md", "The user's **On Me** list holds"),
    ("conversation-loop.md", "For an action you take once the user agrees"),
)
# The agent's guidance that the writer follows for an ask's thread (`writer`). It opens no
# file, so everything it needs is in these paragraphs and the example after each, which
# shows the markup, such as `recommended` on the option the agent advises. Two of the
# agent's paragraphs are left out, on a question that can be answered from it alone and on
# options drawn as results, since a thread stands beside its passage.
WRITING = (
    ("threads.md", "Threads lists each thread by its title"),
    ("conversation-loop.md", "For an action you take once the user agrees"),
    ("authoring-on-me.md", "Each option is a result the user can pick"),
    ("threads.md", "A message is Markdown, and HTML in it draws"),
    ("threads.md", "When a message asks the user to choose among answers"),
    ("threads.md", "A thread shows in a narrow card"),
    ("page-authoring.md", "Link each pull request"),
)
# The model that writes the asks' threads, whatever model the session runs. Its
# request sets no effort, so it answers at the model's default.
WRITER_MODEL = "opus"
# What the writer is told before the agent's guidance (`WRITING`).
WRITER = (
    "You write threads, each a title and a message, that Leaf posts on the user's "
    "page as the agent's own, each asking the user something. The agent, working with "
    "the user in a long session, left these asks to the user in its replies, and notes "
    "from that session say what the user needs to decide on each. You see the notes, "
    "not the conversation, so say only what the notes say: ask what they ask, offer "
    "the answers they give, and advise only where they quote the agent's advice. The "
    "user reads each thread beside the page passage it stands on, so the notes leave out "
    "what that passage shows: say what they do say, each thing once, and keep in full any "
    "wording they quote for the user to judge. The "
    "agent's guidance for asking and for threads follows; write each thread as it says "
    "the agent writes one."
)

# Each kind of finding, as the agent's line names it: the one list of kinds, which
# the answer's schema and form read.
FOUND = {
    "stale": "the page holding what no longer fits the work",
    "settled": "an On Me item already settled",
    "unshown": "work no page shows",
    "overtaken": "a thread of yours the user would misread",
}

ANSWER = {
    "type": "object",
    "properties": {
        "asks": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "page": {"type": "string", "minLength": 1},
                    "title": instructions.WORDS,
                    # The notes the writer writes its message from (`writer`).
                    "text": instructions.WORDS,
                    # The page's words the ask concerns, or "" for the page as a whole.
                    "passage": {"type": "string"},
                    # The earlier question it asks again (`message:<id>`), or "".
                    "again": {"type": "string"},
                    # The agent's words, which ground the ask in the conversation;
                    # Leaf writes only the title, text and passage.
                    "quote": {"type": "string"},
                },
                "required": ["page", "title", "text", "passage", "again", "quote"],
                "additionalProperties": False,
            },
        },
        "findings": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "kind": {"enum": list(FOUND)},
                    "page": {"type": "string", "minLength": 1},
                    "summary": instructions.WORDS,
                    # The agent's or the user's words, which the agent finds the
                    # original message by.
                    "quote": {"type": "string"},
                    # A stale passage's fix, where changing a few words makes it: the
                    # page's words and their replacement (`page_repair.fix`). Making
                    # it required would refuse a whole answer that left it off
                    # another kind of finding.
                    "edit": {
                        "anyOf": [
                            {"type": "null"},
                            {
                                "type": "object",
                                "properties": {
                                    "words": instructions.WORDS,
                                    "replacement": {"type": "string"},
                                },
                                "required": ["words", "replacement"],
                                "additionalProperties": False,
                            },
                        ]
                    },
                },
                "required": ["kind", "page", "summary", "quote"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["asks", "findings"],
    "additionalProperties": False,
}

# The writer's reply (`writer`): a thread for each of the fork's asks, naming the ask
# by its number in the writer's prompt.
WRITTEN = {
    "type": "object",
    "properties": {
        "threads": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "ask": {"type": "integer", "minimum": 1},
                    "title": instructions.WORDS,
                    "text": instructions.WORDS,
                },
                "required": ["ask", "title", "text"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["threads"],
    "additionalProperties": False,
}


def answer_form() -> str:
    """The answer's form, which follows the pages' facts in the fork's question."""
    return (
        "Reply with only this JSON object, no code fence, with empty lists where there "
        "is nothing, and each title short plain text:\n"
        '{"asks": [{"page": "<page path>", "title": "<title>", "text": '
        '"<notes>", "passage": "<the page\'s words, or empty>", "again": "<the '
        'id of the question it asks again, or empty>", "quote": "<the agent\'s '
        'words>"}], "findings": [{"kind": '
        + " or ".join(f'"{kind}"' for kind in FOUND)
        + ', "page": "<page path>", "summary": "<summary>", "quote": "<the words it '
        'rests on>", "edit": {"words": "<the page\'s words>", "replacement": "<the '
        'new words>"} or null}]}'
    )


# The words that open the fork's question, which the replay and the transcript carry.
OPENING = "<leaf-fork-check>"


def page_facts(page_dir: Path, state: dict, events: list) -> dict:
    """What the fork is shown of the page at `page_dir`, from `state` as `leaf page
    state` prints it and the page's `events`, both read in one open transaction:

    - `on_me`: what the page lists On Me.
    - `gated`: questions still open that wait on the agent first, as a choice does once
      the user answers it with a question of their own. On Me lists each again after the
      agent answers, so the fork asks none of them.
    - `asked`: questions the agent asked in threads that have ended, each with how it
      ended and the id that `thread.ask_again` takes, so the fork repeats one under its
      id rather than wording it anew.
    - `started`: each item the agent has started, with the line it gave the start
      (`tasks.item_starts`).
    - `text`: the page's words as the user reads them (`page_text`)."""
    from leaf.agents.thread import widget_question
    from leaf.base.files import latest_revision
    from leaf.records.tasks import item_starts

    threads = {thread["id"]: thread for thread in state["threads"]}
    questions = {item["id"]: item for item in state["questions"]}
    tasks = {item["id"]: item for item in state["tasks"]}
    updates = {workflow["id"]: workflow for workflow in state["workflows"]}

    # What each message asking a question says now, edits included: a question asked
    # again stands on its newest message, while its record keeps the first one's
    # words.
    asking = {record.get("message") for record in state["questions"]}
    said = {}
    for event in events:
        if event["kind"] == "edit" and event["message"] in said and "text" in event:
            said[event["message"]] = event["text"]
        elif event["id"] in asking:
            said[event["id"]] = event.get("text")

    def words(record: dict) -> str:
        """A question's words. One asked in words reads as its message does now. A
        widget's reads as its own prompt, or, where it has none, as its message does,
        such as a choice under the message that asks it."""
        prompt, message = record["prompt"].get("text"), said.get(record.get("message"))
        in_words = record["source"]["kind"] == "message"
        text = ((message or prompt) if in_words else (prompt or message)) or ""
        return " ".join(text.split())[:300]

    def thread_named(thread: str) -> str:
        title = (threads.get(thread) or {}).get("title")
        return f'"{title}"' if title else "an untitled thread"

    def question(record: dict) -> str:
        """A question the agent asked, as the fork reads it: in words, by a widget in
        a thread message, or by a widget on the page."""
        if record["source"]["kind"] == "message":
            return (
                f"a reply to the agent's message in {thread_named(record['thread'])}: "
                f"{words(record)}"
            )
        if record.get("message"):
            return (
                f"decision in the agent's message in "
                f"{thread_named(record['thread'])}: {words(record)}"
            )
        return f"decision: {words(record)}"

    # A row stands for its thread, which may hold more than one question (`also`).
    on_me = [
        question(questions[identity])
        if row["kind"] == "question"
        else "an update of the user's to send again"
        for row in state["on_lists"]["on_user"]
        for identity in (row["id"], *row["also"])
    ]
    # The agent's questions alone: a task asks the user nothing.
    asking_user = state["questions"]
    gated = [
        question(record)
        for record in asking_user
        if record["state"] != "ended" and record["next_actor"] == "agent"
    ]

    def ended(record: dict) -> str | None:
        """How a question ended: answered by the user, or closed with its thread, naming
        who closed it if the thread is still closed (`questions`). None while it is
        open."""
        if record["state"] == "ended":
            return "answered"
        if record["next_actor"] is not None:
            return None
        closer = (threads.get(record["thread"]) or {}).get("resolved")
        return f"closed by the {closer}" if closer else "closed"

    asked: dict[str, str] = {}
    for record in asking_user:
        if record.get("message") and (how := ended(record)):
            # By the id `thread.ask_again` takes: a question asked in words by its
            # own, and a widget's by the message holding it.
            name = (
                record["id"]
                if record["source"]["kind"] == "message"
                else widget_question(record["message"])
            )
            asked.setdefault(
                name,
                f"{name}, in {thread_named(record['thread'])}, {how}: {words(record)}",
            )
    started = []
    for item, start in item_starts(events).items():
        task = tasks.get(item)
        if task and task["source"]["kind"] == "task" and task["state"] != "ended":
            about = f'the agent\'s task "{task["prompt"]["text"]}"'
        elif item in updates:
            subject = updates[item]["subject"]
            about = (
                "the user's message in "
                + thread_named(subject["id"]).replace('"', 'thread "', 1)
                if subject["kind"] == "thread"
                else f"the user's answer on {subject['kind']} {subject['id']}"
            )
        else:
            continue
        started.append({"item": item, "about": about, "line": start["text"]})
    revision = latest_revision(page_dir)
    return {
        "title": state["title"],
        "path": state["page"],
        "on_me": on_me,
        "gated": gated,
        "asked": list(asked.values()),
        "started": started,
        "text": ""
        if revision is None
        else page_text(page_repair.reading(page_dir, events, revision).passages()),
    }


def _block(facts: dict) -> str:
    def lines(items: list[str]) -> str:
        return "\n".join(f"- {item}" for item in items) or "(none)"

    parts = [
        f'Page "{facts["title"]}" ({facts["path"]})',
        f"On Me, what the page lists as waiting on the user:\n{lines(facts['on_me'])}",
    ]
    if facts.get("gated"):
        parts.append(
            "Asked on the page and still open, each waiting on the agent before "
            "On Me lists it again; ask none of these again:\n" + lines(facts["gated"])
        )
    if facts.get("asked"):
        parts.append(
            "Asked on the page and no longer On Me; don't word one anew, and give "
            "the id of one an ask asks again:\n" + lines(facts["asked"])
        )
    parts.append(
        "Started items, which the page shows as under way, each with its line:\n"
        + lines(
            [
                f'{item["item"]}, {item["about"]}: "{item["line"]}"'
                for item in facts["started"]
            ]
        )
    )
    if facts.get("text"):
        parts.append(
            "What the page says now, as the user reads it, one block per line:\n"
            + facts["text"]
        )
    return "\n".join(parts)


def fork_prompt(pages: list[dict]) -> str:
    """The fork's one message: the check's prompt (`REFERENCE`), the agent's guidance
    for asking (`GUIDANCE`), each page's facts (`page_facts`) and the answer's form
    (`answer_form`)."""
    blocks = "\n\n".join(_block(facts) for facts in pages)
    rules = "\n\n".join(instructions.guidance(GUIDANCE))
    return (
        f"{OPENING}\n{REFERENCE.read_text().strip()}\n\n## Leaf's guidance for "
        f"asking\n\n{rules}\n\n## Page state\n\n{blocks}\n\n{answer_form()}\n"
        "</leaf-fork-check>"
    )


def writer(answer: dict, asked: dict | None, run: dict) -> dict:
    """The completion that writes a thread's title and message for each of `answer`'s
    asks, by the agent's guidance for threads (`WRITER`, `WRITING`). It sees each ask's
    notes, working title and passage, and neither the conversation nor the page.
    `written` takes its report, whose basis carries `answer`, the turn the fork read
    (`asked`) and the fork's usage and time (`run`)."""
    import uuid

    notes = "\n\n".join(
        f"## Ask {number}\n\nWorking title: {ask['title']}\n\nThe page passage "
        f"it stands on: {ask['passage'].strip() or 'the page as a whole'}\n\nNotes "
        f"from the session:\n{ask['text']}"
        for number, ask in enumerate(answer["asks"], 1)
    )
    # The writer often leaves a double-quoted attribute unescaped, which loses the thread.
    prompt = (
        f"{notes}\n\nReply with only this JSON object, no code fence, with a thread "
        "for each ask above, each title short plain text and each HTML attribute in "
        'single quotes: {"threads": [{"ask": '
        '<its number>, "title": "<title>", '
        '"text": "<the message, Markdown and HTML as `leaf thread` takes it>"}]}'
    )
    return instructions.complete(
        f"ask:{uuid.uuid4().hex}",
        {
            "model": WRITER_MODEL,
            "system": "\n\n".join([WRITER, *instructions.guidance(WRITING)]),
            "prompt": prompt,
            "maxTokens": 16_000,
        },
        {"kind": "ask", **(asked or {}), "answer": answer, "run": run},
    )


def basis(session_id: str) -> dict | None:
    """The turn a fork reads, as the session's lifecycle names it."""
    record = session_record(session_id)
    return record and {"turn": record["turn"], "opened": record["turn_opened"]}


def turn_ended(session_id: str, pages: list[dict]) -> dict | None:
    """The fork to make as a main-loop turn ends (`hooks.cmd_fork`), asked about
    `pages`, the facts of each page the session holds (`page_facts`), or None where it
    holds none. Its basis names the turn the fork reads (`basis`), and `checked` takes
    its report."""
    import uuid

    if not pages:
        return None
    turn = {"kind": "check", **(basis(session_id) or {})}
    return {
        "do": [
            instructions.light_fork(
                f"check:{uuid.uuid4().hex}", fork_prompt(pages), turn
            )
        ]
    }


def checked(session_id: str, payload: dict) -> dict:
    """Take the module's report of the fork (`hooks.cmd_fork`), and return what Leaf
    wrote, changed and told the agent (`take_answer`), the instructions to run next
    (`do`), and a line for the module's debug log. Where the answer has asks, the next
    instruction is the completion writing their threads, and nothing is applied until
    it reports (`written`). An answer that doesn't fit `ANSWER` applies nothing and
    says why (`refused`)."""
    from leaf.base.refusals import Refused

    basis = payload["basis"]
    asked = (
        {"turn": basis["turn"], "opened": basis["opened"]} if "turn" in basis else None
    )
    failed = payload.get("failed")
    run = {"run": payload["done"], **instructions.run_facts(payload)}
    if failed is not None:
        run["failed"] = failed
    text = payload.get("answer")
    try:
        applied = take_answer(session_id, text, asked, run)
    except Refused as error:
        return {
            "wrote": [],
            "changed": [],
            "told": [],
            "refused": str(error),
            "log": f"the turn-end check wrote nothing: {error}",
        }
    if text is None:
        return {
            **applied,
            "log": f"the turn-end check's fork gave no answer ({failed})",
        }
    if any(step["do"] == "complete" for step in applied.get("do", [])):
        return {
            **applied,
            "log": "the turn-end check asked the writer for the asks' threads",
        }
    return {**applied, "log": _logged(applied)}


def _logged(applied: dict) -> str:
    """The module's debug-log line saying what `apply_answer` wrote, changed, told
    and started."""
    counts = [
        f"{len(applied[part])} {noun}{'' if len(applied[part]) == 1 else 's'}"
        for part, noun in (
            ("wrote", "record"),
            ("changed", "passage"),
            ("told", "line"),
        )
    ]
    dropped = (
        f", and wrote no records on a page where {applied['dropped']}"
        if applied.get("dropped")
        else ""
    )
    repairs = len(applied.get("do", []))
    plural = "" if repairs == 1 else "s"
    started = f", started {repairs} page repair{plural}" if repairs else ""
    return (
        f"the turn-end check wrote {counts[0]}, changed {counts[1]}{started} and "
        f"told the agent {counts[2]}{dropped}"
    )


def take_answer(
    session_id: str, text: str | None, asked: dict | None, run: dict | None = None
) -> dict:
    """Apply `text`, the fork's reply about the turn `asked` (`apply_answer`), or, where
    it has asks and that turn is still the session's latest, return the completion that
    writes their threads (`writer`). The whole answer then waits for the threads
    (`written`), so its records and lines go out together. `run` holds the fork's usage
    and time, and why it failed where `text` is None. A fork that failed, or whose
    answer doesn't fit `ANSWER`, leaves only a note in each page's diagnostics."""
    from leaf.base.refusals import Refused
    from leaf.records.transaction import held_pages

    run = run or {}

    def note(outcome: dict) -> None:
        for page_dir in held_pages(session_id):
            _note(page_dir, session_id, asked, outcome)

    if text is None:
        note(run)
        return {"wrote": [], "changed": [], "told": []}
    try:
        answer = instructions.read_answer(text, ANSWER)
    except Refused as error:
        note({**run, "refused": str(error), "answer": text})
        raise
    if answer["asks"] and basis(session_id) == asked:
        return {
            "do": [writer(answer, asked, run)],
            "wrote": [],
            "changed": [],
            "told": [],
        }
    return apply_answer(session_id, answer, asked, run)


def _note(
    page_dir: Path,
    session_id: str,
    asked: dict | None,
    outcome: dict,
    kind: str = "turn_end_check",
) -> None:
    """Note what came of a turn-end fork, or of the repair it started (`kind`
    `page_repair`), in `page_dir`'s diagnostics."""
    from leaf.log.observation_log import note

    note(
        page_dir,
        {
            "type": kind,
            "session": session_id,
            "turn": asked and asked["turn"],
            **outcome,
        },
    )


# The most of a page's text the fork is shown, about 100K tokens. Each check sends the
# text as uncached input, so a page of megabytes would cost about a dollar a check. The
# fork finds nothing stale in the text it doesn't see. The maintainer accepts this cap only
# as a place to start: showing the fork what changed since its last check, or the passages it
# asks for, would replace it.
PAGE_TEXT_CHARS = 300_000


def page_text(passages) -> str:
    """`passages`' words, a block to a line (`page_repair.lines`), cut at the last line
    that ends within `PAGE_TEXT_CHARS`, with a line saying how much was cut, so the fork
    doesn't report work as unshown that the cut text could show. What a widget's module
    draws is not among them (`source/passages.py`)."""
    text = page_repair.lines(passages)
    if len(text) <= PAGE_TEXT_CHARS:
        return text
    end = text.rfind("\n", 0, PAGE_TEXT_CHARS) + 1 or PAGE_TEXT_CHARS
    return (
        f"{text[:end].rstrip()}\n[Leaf cut the page's text here, leaving out its last "
        f"{len(text) - end:,} characters. Report no work as unshown that they could "
        "show.]\n"
    )


def apply_answer(
    session_id: str, answer: dict, asked: dict | None, run: dict | None = None
) -> dict:
    """Act on `answer` for each page `session_id` holds. While the session's latest turn
    is still `asked`, put its asks On Me (`_ask`), make each stale passage's fix where
    the check gave one (`page_repair.fix`), and start one repair fork on the stale
    passages still unfixed (`repair`). Queue a line for the agent about each ask and fix,
    and, whatever turn has opened since, about each other finding (`_found`). Returns
    what it wrote, changed and told, the repair forks to start (`do`), and why it posted
    no asks where another turn stopped it (`dropped`). Each page's diagnostics note what
    the fork named there and what came of it, with `run`."""
    from leaf.base.leases import page_locked
    from leaf.records.transaction import PageTransaction, held_pages

    wrote: list[dict] = []
    changed: list[dict] = []
    told: list[str] = []
    repairs: list[dict] = []
    dropped = None
    for page_dir in held_pages(session_id):
        path = str(page_dir)
        mine = {
            part: [item for item in answer[part] if item["page"] == path]
            for part in ("asks", "findings")
        }
        if not any(mine.values()):
            _note(page_dir, session_id, asked, {**mine, **(run or {})})
            continue
        here = {"wrote": [], "changed": [], "told": 0}
        # The page as a command's write takes it (`leases.contract_writer`), then the
        # session, in the lifecycle's lock order (`PageTransaction.publishing_claim`),
        # so no turn opens between reading the turn and queueing what it wrote.
        try:
            with (
                page_locked(page_dir),
                PageTransaction(page_dir) as page,
                flocked(session_lock_path(session_id)),
            ):
                claim = page.active_claim
                if claim is None or claim["id"] != session_id:
                    continue
                identity = {"agent": claim["agent"], "session": claim["id"]}
                current = basis(session_id) == asked
                lines, unfixed = [], []
                # A record refused partway leaves those before it on the page, so the
                # agent hears of each record written, whatever stops the rest.
                try:
                    if mine["asks"] and not current:
                        dropped = "another turn opened since the fork was made"
                        here["dropped"] = dropped
                    elif mine["asks"]:
                        for record, line in _ask(
                            page_dir, page, mine["asks"], identity
                        ):
                            if record is not None:
                                wrote.append(record)
                                here["wrote"].append(record["id"])
                            lines.append(line)
                    # After the asks, which stand on the words the fork read.
                    for item in mine["findings"]:
                        stale = current and item["kind"] == "stale"
                        edit = item.get("edit")
                        fixed = (
                            page_repair.fix(page_dir, page, edit)
                            if stale and edit
                            else None
                        )
                        if fixed:
                            changed.append({"page": path, **fixed})
                            here["changed"].append(fixed)
                        elif stale:
                            unfixed.append(item)
                            continue
                        lines.append(
                            _found(
                                path,
                                item,
                                session_id,
                                current,
                                [fixed] if fixed else None,
                            )
                        )
                    # After the fixes, so the revision the repair starts from holds them and
                    # the words reported for the repair leave them out.
                    if unfixed:
                        repairs.append(repair(page_dir, unfixed, asked))
                        here["repair"] = repairs[-1]["id"]
                except Exception as error:
                    here["error"] = str(error)
                    raise
                finally:
                    agent_queue.queue_locked(session_id, lines)
                    told.extend(lines)
                    here["told"] = len(lines)
                    _note(page_dir, session_id, asked, {**mine, **here, **(run or {})})
        except FileNotFoundError:
            continue
    return {
        "wrote": wrote,
        "changed": changed,
        "told": told,
        **({"do": repairs} if repairs else {}),
        **({"dropped": dropped} if dropped else {}),
    }


def written(session_id: str, payload: dict) -> dict:
    """Apply the fork's answer once the writer has reported (`hooks.cmd_fork`). The
    report's `text` holds a thread for each ask (`WRITTEN`), and its `basis` the fork's
    answer, the turn it read and its run (`writer`). An ask that exactly one thread names
    takes that thread's title and message, keeping the fork's own in `notes`. Any other
    ask, which is every ask where the writer failed, goes to the agent to put to the
    user itself (`_unasked`), and the answer's findings still apply. Where this
    step itself failed, the module reports again with `step_failed`, which applies
    nothing and only notes why. Returns what Leaf
    wrote, changed and told, and a line for the module's debug log."""
    from leaf.base.refusals import Refused
    from leaf.records.transaction import held_pages

    held = payload["basis"]
    asked = {"turn": held["turn"], "opened": held["opened"]} if "turn" in held else None
    answer, run = held["answer"], held["run"]
    wrote = instructions.run_facts(payload)
    if payload.get("step_failed"):
        failed = f"Leaf applied nothing from this report: {payload['failed']}"
        for page_dir in held_pages(session_id):
            path = str(page_dir)
            mine = {
                part: [item for item in answer[part] if item["page"] == path]
                for part in ("asks", "findings")
            }
            noted = {**mine, **run, "writer": wrote, "failed": failed}
            _note(page_dir, session_id, asked, noted)
        return {
            "wrote": [],
            "changed": [],
            "told": [],
            "log": f"the turn-end check: {failed}",
        }
    if payload.get("text") is None:
        threads, unwritten = {}, f"the writer gave no reply: {payload.get('failed')}"
    else:
        try:
            replied = instructions.read_answer(payload["text"], WRITTEN)["threads"]
            named = Counter(thread["ask"] for thread in replied)
            threads = {t["ask"]: t for t in replied if named[t["ask"]] == 1}
            unwritten = "the writer wrote no thread for it, or more than one"
        except Refused as error:
            threads, unwritten = {}, f"the writer's reply was refused: {error}"
    asks = [
        {
            **ask,
            "title": threads[number]["title"],
            "text": threads[number]["text"],
            "notes": {"title": ask["title"], "text": ask["text"]},
        }
        if number in threads
        else {**ask, "unwritten": unwritten}
        for number, ask in enumerate(answer["asks"], 1)
    ]
    applied = apply_answer(
        session_id, {**answer, "asks": asks}, asked, {**run, "writer": wrote}
    )
    return {**applied, "log": _logged(applied)}


def repair(page_dir: Path, items: list[dict], asked: dict | None) -> dict:
    """The instruction starting the repair fork (`instructions.spawn_fork`) on the stale
    passages `items` of the page at `page_dir` (`page_repair.prompt`). `repaired` takes
    its report, whose basis carries the findings, the turn the check read (`asked`) and
    the revision the repair starts from."""
    import uuid

    from leaf.base.files import require_revision

    return instructions.spawn_fork(
        f"repair:{uuid.uuid4().hex}",
        page_repair.prompt(page_dir, items),
        {
            "kind": "repair",
            **(asked or {}),
            "page": str(page_dir),
            "findings": items,
            "revision": require_revision(page_dir),
        },
    )


def repaired(session_id: str, payload: dict) -> dict:
    """Take the end of the repair fork that `repair` started (`hooks.cmd_fork`). Leaf
    activates the page's source as it activates an agent's save, and queues a line
    giving the words that differ from the revision the repair started from
    (`page_repair.activated`) and what the fork says it left undone, its `answer`
    (`REPAIRED`). Where no words differ, each finding goes to the agent as the check
    found it, with why (`_found`). An answer that doesn't parse is quoted as the fork's
    account. Where an earlier run of this step failed (`step_failed`), the agent hears
    that the page may hold edits Leaf hasn't activated, and which revision to compare it
    with. Returns what Leaf changed and told, and a line for the module's debug log."""
    from leaf.base.files import require_revision, revision_path
    from leaf.base.leases import page_locked
    from leaf.base.refusals import Refused
    from leaf.records.revisioning import activate_source
    from leaf.records.transaction import PageTransaction

    held = payload["basis"]
    asked = {"turn": held["turn"], "opened": held["opened"]} if "turn" in held else None
    page_dir, items, path = Path(held["page"]), held["findings"], held["page"]
    run = {"run": payload["done"], **instructions.run_facts(payload)}
    if payload.get("step_failed"):
        failed = f"Leaf applied nothing from this report: {payload['failed']}"
        noted = {**run, "outcome": "failed", "failed": failed}
        _note(page_dir, session_id, asked, noted, "page_repair")
        line = (
            f"Leaf's turn-end check started a fork to repair {path}/index.html at "
            f"revision {held['revision']} and couldn't read what came of it "
            f"({payload['failed']}). The page may hold edits Leaf hasn't activated: compare "
            f"index.html with {revision_path(page_dir, held['revision'])} before you "
            "build on it."
        )
        agent_queue.queue(session_id, [line])
        return {"changed": [], "told": [line], "log": f"the page repair: {failed}"}
    if (answer := payload.get("answer")) is None:
        stopped = f"The repair fork gave no answer: {payload['failed']}."
        why, left = stopped, f"\n{stopped} Check what it left undone."
    else:
        try:
            undone = instructions.read_answer(answer, page_repair.REPAIRED)["undone"]
        except Refused:
            undone = answer
        account = undone or "it said nothing was left undone"
        why = f"The repair fork changed none of the page's words: {account}"
        left = f"\nThe repair left this undone: {undone}" if undone else ""
    changes, lines = [], []
    try:
        with (
            page_locked(page_dir),
            PageTransaction(page_dir) as page,
            flocked(session_lock_path(session_id)),
        ):
            current = basis(session_id) == asked
            error = activate_source(page_dir, transaction=page).error
            if error is not None:
                why = (
                    f"{path}/index.html doesn't pass its check now, so Leaf activated "
                    f"nothing the repair fork saved: {error}"
                )
            else:
                changes = page_repair.changes(
                    *(
                        page_repair.lines(
                            page_repair.reading(
                                page_dir, page.events, revision
                            ).passages()
                        )
                        for revision in (held["revision"], require_revision(page_dir))
                    )
                )
            if changes:
                lines = [page_repair.activated(path, changes, items) + left]
            else:
                lines = [
                    _found(path, item, session_id, current, why=why) for item in items
                ]
            agent_queue.queue_locked(session_id, lines)
    except FileNotFoundError:
        pass
    ended = "changed" if changes else "unchanged" if answer is not None else "stopped"
    outcome = {
        **run,
        "outcome": ended,
        "answer": answer,
        "changed": changes,
        "told": len(lines),
    }
    _note(page_dir, session_id, asked, outcome, "page_repair")
    counts = f"{len(changes)} passage{'' if len(changes) == 1 else 's'}"
    return {
        "changed": changes,
        "told": lines,
        "log": f"the page repair changed {counts} and told the agent",
    }


def _ask(page_dir: Path, page, asks: list[dict], identity: dict):
    """Post each of `asks` in `page`, an open transaction, as the agent's own message,
    yielding the record with the line telling the agent. A widget in the message that
    asks, such as a choice, asks the question, and otherwise the message asks it in
    words.

    An ask that repeats an earlier question (`again`) goes in that question's thread
    (`ask_again`), which reopens if it was closed. Any other opens a thread, as does one
    whose `again` names no question Leaf can ask again, since the fork has no second try.

    Two kinds of ask post nothing. Their record is None, and their line leaves the agent
    something to do:

    - One whose message the writer didn't write, or Leaf refuses, as for HTML that
      doesn't validate. The agent asks the user itself (`_unasked`).
    - One whose earlier question's thread still owes the user a reply. The question is
      On Me again once the agent replies there (`_owed`)."""
    from leaf.agents.thread import OwedAnswer
    from leaf.base.findings import Rejected
    from leaf.records.authored_checks.admission import checked_text
    from leaf.source.vocabulary import require_registry

    registry = require_registry(page_dir)
    for item in asks:
        title, text = collapse(item["title"]), item["text"]
        if "unwritten" in item:
            reason = item["unwritten"]
            yield None, _unasked(str(page_dir), title, text, reason, notes=True)
            continue
        passage, again = item["passage"].strip(), item["again"].strip()
        ask = (page_dir, page, title, text, passage, again, identity, registry)
        try:
            checked_text(page_dir, text, html=True)
            record, found = _ask_one(*ask)
        except Rejected as error:
            yield None, _unasked(str(page_dir), title, text, error)
            continue
        except OwedAnswer as owed:
            yield None, _owed(str(page_dir), title, again, owed)
            continue
        yield record, _told(str(page_dir), title, text, passage, record, again, found)


def _ask_one(
    page_dir, page, title, text, passage, again, identity, registry
) -> tuple[dict, list]:
    """Post one ask, in the thread of the question it asks `again` or in a thread of its
    own, and return its record and what Leaf noted beside it. Raises where Leaf refuses
    its HTML (`_ask`)."""
    from leaf.agents.thread import ask_again, markup_asks
    from leaf.source.passages import drawn_markup

    if again and (record := ask_again(page, again, text, identity)):
        return record, []
    asks = markup_asks(drawn_markup(text), registry)
    return _put(page_dir, page, title, text, identity, not asks, passage)


def _found(
    path: str,
    item: dict,
    session_id: str,
    current: bool,
    changes: list[dict] | None = None,
    why: str | None = None,
) -> str:
    """The line passing one finding to the agent. Where Leaf made `changes` for it, the
    line gives the words changed (`page_repair.activated`). Otherwise it gives the
    finding, which turn the fork read (`current` where no turn has opened since), the
    words in the transcript it rests on, which the agent can search for after a
    compaction, and `why` Leaf changed nothing. For an `overtaken` thread it also quotes
    the agent's guidance for repairing one."""
    if changes:
        return page_repair.activated(path, changes, [item])
    turn = "your last turn" if current else "a turn before the user's latest message"
    quoted = "\n".join(f"> {line}" for line in item["quote"].splitlines())
    rests = (
        f"\nIt rests on these words in this session's transcript (session "
        f"{session_id}):\n{quoted}"
        if quoted
        else ""
    )
    how = (
        "\nYour guidance for it (threads.md):\n"
        + instructions.reference_paragraph(
            "threads.md", "The user comes back to a thread"
        )
        if item["kind"] == "overtaken"
        else ""
    )
    because = f"\n{why.strip()}" if why else ""
    return (
        f"Leaf's turn-end check read {turn} and found {FOUND[item['kind']]} on "
        f"{path}: {item['summary']}{rests}{how}{because}\n"
        "Leaf changed nothing for this; act on it if it still holds."
    )


def _put(page_dir, page, title, text, identity, question, passage) -> tuple:
    """Open a thread for one ask in `page`, an open transaction, on `passage` where it
    names one, and return its record and what Leaf noted beside it, such as that the
    page's files don't show `passage` exactly once. `question` says the message asks in
    words, where no widget in it asks."""
    from leaf.agents.thread import open_thread

    return open_thread(
        page_dir,
        page,
        text,
        passage,
        title=title,
        question=question,
        identity=identity,
    )


def _unasked(path: str, title: str, text: str, reason: object, *, notes=False) -> str:
    """The line handing the agent an ask Leaf didn't post, so that the agent asks the
    user itself: the message Leaf refused, or with `notes` the fork's notes where the
    writer wrote no message, and the reason."""
    quoted = "\n".join(f"> {line}" for line in text.splitlines())
    source, why = (
        ("from these notes", "Its message wasn't written")
        if notes
        else ("with this message", "It refused the message")
    )
    return (
        f"From your last reply, Leaf's turn-end check would have asked the user "
        f'"{title}" On Me in {path} {source}:\n{quoted}\n{why}, so nothing was asked: '
        f"{reason}\nIf it is still theirs to decide, ask it yourself "
        "(`references/threads.md`)."
    )


def _owed(path: str, title: str, again: str, owed: Exception) -> str:
    """The line telling the agent that Leaf asked nothing, because the thread of the
    question an ask repeats (`again`) waits on the agent's reply."""
    question = f"message:{again.removeprefix('message:')}"
    return (
        f"From your last reply, Leaf's turn-end check would have asked the user "
        f'"{title}" On Me again, in the thread of {question} on {path}, but that '
        f"thread waits on your reply: {owed}. The question is On Me again once you "
        "reply there, so Leaf asked nothing."
    )


def _told(
    path: str,
    title: str,
    text: str,
    passage: str,
    record: dict,
    again: str,
    found: list,
) -> str:
    """The line telling the agent what Leaf asked as its own, in which thread, what Leaf
    noted beside it (`found`), and how the user's answer will reach it."""
    from leaf.log.questions import question_ids

    if record["kind"] == "reply":
        if "question" in record:
            # In words: under the question's own id, or the reply's where it asks a
            # choice's question anew.
            [question] = question_ids(record)
            put = (
                f" again, as {question}, with your message {record['id']} in its thread"
            )
        else:
            question = f"message:{again.removeprefix('message:')}"
            put = (
                f" again, with your message {record['id']} in the thread of {question}"
            )
        put += f" on {path}, which reopens the thread if it was closed"
    else:
        where = f'"{passage}" in {path}' if "anchor" in record else f"{path} as a whole"
        put = (
            f", in a new thread {'quoting' if 'anchor' in record else 'on'} {where}, "
            f"opened by your message {record['id']}"
        )
    quoted = "\n".join(f"> {line}" for line in text.splitlines())
    answer = (
        "the user's reply reaches you as any reply does"
        if record.get("question")
        else "the user's answer in its widget reaches you as any answer does"
    )
    withdraw = f"leaf thread resolve {path} {record['id']}"
    noted = "".join(f"{finding}.\n" for finding in found)
    return (
        f'From your last reply, Leaf\'s turn-end check asked the user "{title}" On '
        f"Me{put}:\n{quoted}\n"
        f"{noted}It is yours like any message you write: {answer}; edit it, ask it "
        f"another way, or resolve its thread with `{withdraw}` if it isn't theirs to "
        "decide."
    )
