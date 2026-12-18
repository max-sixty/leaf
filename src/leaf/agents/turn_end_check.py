"""Leaf's turn-end check: a fork of the agent's conversation, made as each of its
turns ends, that checks the pages the session holds against the conversation. It puts
On Me what the agent left to the user without putting it there, has Leaf repair what
a page still says that no longer fits the work, and passes the agent what else it
finds out of date. It is experimental, and runs only in Claude Code.

An agent does the user's work and Leaf's bookkeeping in one context, and late in long
sessions the bookkeeping slips: sessions holding live pages leave the decisions waiting
on the user only in their chat replies, so On Me reads empty, and rewording the skill
doesn't reliably change that. A fork of the whole conversation reads
what the agent said, so Leaf asks one. The user chose this shape over a digest of the
final reply and an advisor that prompts the agent. They split its results by who can
act on them: Leaf writes a result only where the fork's answer settles it, an ask On
Me or the repair of a stale passage, and everything else reaches the agent as a
message, which it acts on or forks off, so for those findings alone the fork is the
advisor they otherwise rejected. Only the agent opens a task on its own list, since
that list holds work the user wants done.

Four principles, the user's, bound what the fork may do:

- It adds attention, and one actor on the page. The fork is the agent looking again
  at its own bookkeeping; it does none of the user's work. The one actor Leaf adds is
  the repair fork, which Leaf asks to change only the page's source and companions,
  and starts only while no turn has opened since the fork read the conversation.
- The user never meets it. What it writes is the agent's own record, authored by the
  agent's session with nothing marking the fork, and it adds no mark, message, status
  or control of its own: the user rejected marking its tasks "added by Leaf" as a
  second entity on the page. The repair fork is the exception: its row shows under
  the prompt as any agent's does. Leaf starts it only in the permission modes that
  keep its calls from asking the user (`UNASKED_MODES` in `hooks/claude-code.ts`);
  in any other, Leaf passes the agent each stale passage the fork would have
  repaired, as the check found it.
- The agent stays sovereign, hearing each record and each repair as
  `agent_queue.py` says. Leaf shows the fork the questions On Me no longer holds,
  answered or closed, each with its id, so the fork doesn't word one anew and asks
  one again under its id. It writes no record and starts no repair once a turn has
  opened since the fork read the conversation (`basis`), since that turn's agent, or
  the user who opened it, has the newer reading. A finding still reaches the agent
  then, naming the turn it came from, since the agent judges whether it still holds.
- It is a check, not a review. It answers briefly from what it holds:
  the conversation it inherits, which the cache serves, and the page facts Leaf
  hands it. It does no research, so each thing Leaf asks of it must be one those
  two settle, and it leaves out a finding they don't.
  Claude Code's `$.model.fork` already denies every tool call and stops the fork
  after a second request (read in 2.1.325's source), so the rule bounds what Leaf
  asks rather than what the fork can do. Leaf's question is never cached, and an
  uncached token costs ten times a cached one.

What the fork is asked is prose beside this module,
`src/leaf/agents/turn-end-check.md`; `fork_prompt` sends it verbatim with each page's
facts and the answer's form. It asks for two things. Asks: what Leaf's rule for On Me puts there
that the agent left to the user and no On Me item holds. The fork reads that rule as
the agent does (`instructions.guidance`), since the user chose that the fork apply Leaf's standard
policy rather than a wording of its own, so a question such as whether a suggested
follow-up goes On Me is settled once, by that rule. They chose the same for how a
question reads. A fork made late in a long session writes as that session's replies
do: the agent's guidance in its prompt didn't move it, and only a copy of each rule it
was seen to miss, on the field it fills, did. So the fork doesn't write the thread. It
gives notes for each ask (`text`): the question, the answers and what each does, the
agent's advice or that it gave none, and the material the decision rests on, quoted,
with words the agent proposed but hadn't written drafted as it would write them. Only
the conversation holds these, so the fork's field names them. A completion that sees
the notes and not the conversation writes the thread, its title and message, from
the agent's own paragraphs on how a question and a thread read (`writer`,
`WRITING`), so a rule for how an ask reads is stated in the reference the agent
reads, and a change to one of those paragraphs reaches the writer. Findings for the agent: anything a page still holds that no
longer fits the work as it now stands, an On Me item already settled elsewhere, work
promised or set running that no page shows, for which the fork sees the items the page
shows started, and an open thread whose agent messages the user would misread
(`overtaken`). The user cut the status line and missed page steps from what the fork is
asked, and has it ask for the asks in Leaf's own words rather than any one user's
markers. They left out an open-ended question about the agent's instructions, which
draws noise findings and loses what it checks against once compaction drops the skill.
What the page state alone settles, such as input not yet delivered, is code's to report
rather than a model's.

The user left status lines out until a session shows a started item's line going stale
while its work runs in the background. The fork could restate a started line the
conversation shows is over and leave current lines alone.

The user chose to try findings for what long sessions forget once compaction drops
the rule a reference states, each kept only if replays of the turns where it should
have fired catch it, a replay of ordinary recent turns stays near the noise without
it, and the fork takes no longer. `overtaken` names a thread the user would misread:
one whose question or state later work overtook, or where an earlier agent message
still gives an answer a later one shows was wrong. The user chose that it say what is
misread and leave the repair to the agent, who can edit, reply or fold. The line
passing it on quotes the agent's guidance for that choice (`_found`): a thread drifts
that far late in a long session, by which time compaction has usually dropped the
reference that holds it. When the fork named the remedy, the agent rewrote a merge
question and folded away the reply bringing the news that question waited on. Leaf
asks for no finding of a section reporting a finding without the material it rests
on: that question misses the case it is for, and on other turns asks for the run or
script behind a count far more often than the user asks for material.

This module is the fork's one home, shared by every harness: what it is asked
(`fork_prompt`, with each page's On Me and started items as `page_facts` selects them
from the page's agent-facing state, which `agent_state.turn_end_facts` reads), the
answer it must give (`ANSWER`), and what Leaf does with that answer
(`apply_answer`). A harness only makes the fork and carries the two halves: Claude
Code's hooks module reports each main-loop turn the model answered (`turn_ended`),
makes the fork Leaf answers with, reports its answer (`checked`), and, where the
answer has asks, makes the completion writing their threads and reports it
(`written`), and, where the answer names a stale passage Leaf didn't fix, starts the
repair fork and reports its end (`repaired`), as it carries every instruction
(`instructions.py`). Leaf applies the answer once, when the threads are written, so its
records and lines go out together as one answer's. Pi's extension would fork by
resending its session, handing the answer back the same way; it doesn't yet. A local
Codex task offers Leaf no way to fork it.

The fork can't author the page, so each ask is the agent's message in a thread, whose
title and message the writer writes as the agent's guidance has it write one
(`defaults.md`, `threads.md`), and Leaf
posts its text as the agent's `leaf thread` command does, drawing the HTML in it. Where the
agent offered answers the user picks among, left them the go-ahead for an action it
takes once they agree, such as a merge, or asked what a step only they can take
showed them, such as whether a build installed, the message usually holds an
`lf-options`, as "Ask for a pick" has the agent write it, so the pick shows as its
state, `1`–`9` answer it, and a reply in words leaves it open, passing it to the
agent until the agent answers. Any other ask, such as what an error the user saw
said, is the message asking it as a question: On Me lists it until the user replies or
settles it, and their reply reaches the agent as any reply does. Where Leaf refuses the
message (`check_markup`), or the writer gives none, as when its call fails, the writer
has no next attempt, so Leaf asks nothing and hands the agent the message or the notes
and why, as a line the agent owes, and the agent asks. The answer's findings still
apply. The module's report after Leaf's own step failed (`step_failed`,
`instructions.py`) applies nothing and notes why, since that step may have applied part of
the answer already. An ask
that asks an earlier question again, such as a step the user took that didn't work
or a choice they closed without picking, names it, and Leaf asks it in its thread
(`thread.ask_again`), a question first asked in words under its own id, as the
agent's `--question <id>` does (`questions`), reopening the thread if the user
closed it. Any other opens a thread of its own, on
the passage the ask concerns where the fork names its words, and otherwise on the
page as a whole. The page places those words as it places any quote: where it doesn't
show them once, the thread stands on the element around the one copy the page's files
hold, or in Threads, and the line telling the agent of the ask says so where the files
don't hold them once (`unplaced-quote`). Where the
question's thread still owes the user a reply, the question
waits on that reply and is On Me again once it is given, so Leaf asks nothing and
tells the agent to reply there. An ask Leaf can't otherwise put in its question's
thread, as where its id names no question, is taken as one naming none, since the
fork has no next attempt.

An action the agent takes once the user agrees, such as a merge waiting on their
approval, is usually asked as a choice the user presses, as the user asked, rather than as a
step in words asking for a reply, which users answer with "yes" or the command the
agent told them to run. So whether an action asks for permission or is a step depends
on who takes it once the user agrees, a rule the fork reads in the agent's guidance
(`conversation-loop.md`).

The fork asks a question again as the agent would, under its id in its thread,
rather than asking a second one beside it, as the user asked: a fork that opens every
ask in a new thread, and sees neither a question the user closed nor any way to ask
it again, opens a second thread on the same subject when the agent restates the step
only in chat. A new question on an old subject still opens a thread of its own. Leaf
drops no ask for its title, as the user decided: matching it against the threads the
agent opened to ask dropped, telling no one, a new question that shared an old
one's title, while the ended questions the fork sees with their ids already keep it
from wording a withdrawn one anew. The fork also sees each question that still stands
while its next move is the agent's, as a choice does once the user answers it with a
question of their own. On Me lists none of them, and a fork shown only On Me reads the
agent restating such a choice in chat as an ask nothing holds, and opens a second
thread on it.

The user asked for the routes a question asked well takes, a widget that asks or a
thread, rather than an ask written as a task on the user titled from the chat line,
whose long title `m` left cut to half a line in the panel. The user removed tasks on
the user altogether (`tasks`): what is asked of the user is answered through the
widget or thread it stands on, never a Done Leaf adds, so a step is asked in a thread
too. A clarifying reply such as "where do I run it?" answers it, as any reply does,
until the agent's answer reopens it (`questions`).

The fork reads each page's words as `passages.page_passages` reads them with each
popover's in place, a block to a line (`page_text`), excluding what a widget's module
draws (such as a data body, external data source, or bound file;
`source/passages.py` owns that boundary). It
therefore sees the rest of what the page says now, text written before a compaction
included, and can quote it exactly. Each check sends that text as uncached input, so a
page of megabytes would cost about a dollar a check. So Leaf shows the fork at most
`PAGE_TEXT_CHARS` of each page's text, about 100K tokens, cut at a line, and a line of
Leaf's then says how much it cut, so the fork reports no work as unshown that the cut
text could show. The user doesn't like this cap and accepts it as a place to start: the fork finds nothing stale
in the text it doesn't see. A design that shows the fork only what it needs, such as
what changed since its last check or the passages it asks to read, would replace it.

Leaf changes what the fork finds stale as `page_repair.py` says; the check starts
each repair fork (`repair`) and takes its end (`repaired`).

Leaf queues one line for each record, finding and repair (`agent_queue.py`). A
finding's line carries the fork's summary, the words from the conversation it rests on
and the session they are in, so the agent can find the original message after a
compaction.

Each page the session holds records its part of the turn-end check in a
`turn_end_check` observation. The instruction id (`run`), fork usage, and time
identify the same model call across pages. Each page records what the fork named
there, what Leaf wrote, changed or told, and why it dropped anything. A written
ask keeps the fork's original title and text in `notes`. The observation also
holds the writer's usage and time (`writer`) and what the fork resent from the
main conversation (`resends` in `hooks/claude-code.ts`, which says where a replay
cuts it), whose `effort` the fork thinks at. A fork that failed, or
gave an answer `ANSWER` refuses, is noted with its reason. A repair records its
end on its one page as a `page_repair` observation: its `run` and `outcome`, the
repair fork's answer or why it gave none, its usage and time, and the words it
changed. Claude Code keeps no copy of a `$.model.fork` exchange, only its token
counts in the debug log, so this record is what a later replay or audit scores
against what the agent did next.

Claude Code's fork reuses the session's cached prefix while its system prompt and
tools match the session's, which `$.model.fork` keeps by resending the main thread's
own last request.

`leaf-dev eval run 'turn-end-check*' --harness claude-code --base` scores a change to
what the fork is asked, how hard it thinks or how Leaf takes its answer, on a short
constructed conversation for each decision the prompt asks about
(`dev/leaf_dev/fork_eval.py`).
"""

from collections import Counter
from pathlib import Path

from leaf.agents import agent_queue, instructions, page_repair
from leaf.base.sessions import session_lock_path, session_record
from leaf.base.state import flocked
from leaf.source.passages import collapse

# What the fork is asked, kept beside this module rather than in the shipped skill.
REFERENCE = Path(__file__).with_name("turn-end-check.md")
# The agent's own guidance the fork follows to tell what it asks, each a paragraph of
# a reference named by the words that open it: what goes On Me, and which action asks
# for permission and which is a step.
GUIDANCE = (
    ("conversation-loop.md", "The user's **On Me** list holds"),
    ("conversation-loop.md", "For an action you take once the user agrees"),
    ("defaults.md", "When only the user can take an action"),
)
# The agent's own guidance the writer follows for an ask's thread (`writer`): what a
# title names, which action asks for permission and which is a step, what a question
# holds, how HTML in a message draws, when it asks with a choice and how it writes one,
# how a message reads in a thread's narrow card, and what it links. The writer opens no file, so what it needs is in these
# paragraphs, or in the example right after one, which it gets with the paragraph and
# which shows the markup, such as `recommended` on the option the agent advises.
WRITING = (
    ("threads.md", "Threads lists each thread by its title"),
    ("conversation-loop.md", "For an action you take once the user agrees"),
    ("defaults.md", "When only the user can take an action"),
    ("defaults.md", "Make each question self-contained"),
    ("defaults.md", "Each option is a result the user can pick"),
    ("defaults.md", "Let the user judge each option by its result"),
    ("threads.md", "A message is Markdown, and HTML in it draws"),
    ("defaults.md", "When a message asks the user to choose among answers"),
    ("threads.md", "An asking widget in a message"),
    ("defaults.md", "A thread shows in a narrow card"),
    ("defaults.md", "Link each pull request"),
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
    "the answers they give, and advise only where they say the agent advised. The "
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
                    # A stale passage's fix where a few words make it: the page's
                    # words and the words to put in their place
                    # (`page_repair.fix`). Optional, since a fork that leaves it
                    # off another kind of finding would otherwise lose the whole
                    # answer.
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
    state` prints it and the page's `events`, both read in one open transaction.

    It is shown the page's On Me, and the questions the agent asked that still stand
    while the next move is the agent's, as a choice does once the user answers it with
    a question of their own (`questions`). On Me lists such a question again once
    the agent has answered or ended the work its answer took on, so the fork asks
    none of them. It is shown the
    questions the agent asked in a thread message, in words or by a widget, that On Me
    no longer holds, each with the id `thread.ask_again` takes, its thread and how it
    ended (answered, or its thread closed), so it words one anew only to ask it again
    under its id. A message of the user's, which an update records, asks the user
    nothing and is in neither list. It is also shown each item the agent has started,
    with the line its start gives it (`tasks.item_starts`), and last the page's words
    as the user reads them, a block to a line (`page_text`)."""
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
        """A question's words: a question asked in words reads as its message now
        does, and a widget's as its own prompt, or where it has none, such as a
        choice under the message that asks it, as its message."""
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
        """How a question On Me no longer holds ended, or None while it stands: the
        user's answer, or a resolve of its thread (`questions`), by whoever the
        thread stands resolved by where it still does."""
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
        if task and task["source"]["kind"] == "promise" and task["state"] != "ended":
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
    """The one message a fork answers: the check's prompt (`REFERENCE`), the agent's
    guidance for asking (`instructions.guidance`), each page's facts (`page_facts`) and the
    answer's form (`answer_form`, `ANSWER`)."""
    blocks = "\n\n".join(_block(facts) for facts in pages)
    rules = "\n\n".join(instructions.guidance(GUIDANCE))
    return (
        f"{OPENING}\n{REFERENCE.read_text().strip()}\n\n## Leaf's guidance for "
        f"asking\n\n{rules}\n\n## Page state\n\n{blocks}\n\n{answer_form()}\n"
        "</leaf-fork-check>"
    )


def writer(answer: dict, asked: dict | None, run: dict) -> dict:
    """The completion that writes a thread, its title and message, for each of
    `answer`'s asks from the fork's notes, as the agent's guidance has the agent write
    one (`WRITER`, `WRITING`). It sees each ask's notes, working title and passage,
    and neither the conversation nor the page. Its report comes back with `answer`,
    the turn the fork read (`asked`) and the fork's usage and time (`run`), which
    `written` applies."""
    import uuid

    notes = "\n\n".join(
        f"## Ask {number}\n\nWorking title: {ask['title']}\n\nThe page passage "
        f"it stands on: {ask['passage'].strip() or 'the page as a whole'}\n\nNotes "
        f"from the session:\n{ask['text']}"
        for number, ask in enumerate(answer["asks"], 1)
    )
    prompt = (
        f"{notes}\n\nReply with only this JSON object, no code fence, with a thread "
        'for each ask above, each title short plain text: {"threads": [{"ask": '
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
    """Leaf's answer to the end of a main-loop turn the model answered
    (`hooks.cmd_fork`): the fork to make with the turn-end check's question about
    `pages`, what the fork is shown of each page the session holds (`page_facts`),
    or None where there are none. Its basis is the turn the fork reads (`basis`),
    which its answer comes back with (`checked`)."""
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
    """What Leaf wrote, changed and told from the turn-end check's fork as the module
    reports it (`hooks.cmd_fork`): its `answer`, or why there is none (`failed`), with
    its `usage`, `elapsed_ms` and what it resent of the main thread's conversation
    (`resent`, noted as `request`) where the harness gives them (`take_answer`), and a
    line for the module's debug log saying what came of it, and the repair forks to
    start (`do`). An answer with asks instead lists the completion that writes their
    threads (`do`), which the module makes next and whose report applies the answer
    (`written`). An answer `ANSWER` refuses writes nothing, and says why
    (`refused`)."""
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
    """What Leaf wrote and told from `text`, the fork's reply to the question asked at
    `asked`, its `basis` (`apply_answer`); `run` holds the fork's usage and time, and
    why it failed where `text` is None. An answer with asks, while the turn is still
    the one the fork read, waits for their threads: Leaf lists the completion writing
    them (`writer`) and applies the answer once it reports (`written`), so each record
    and line goes out together, as one answer's. A fork that failed, or whose answer
    `ANSWER` refuses, writes only its note in each page's diagnostics."""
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


# The most of a page's text the fork is shown: about 100K tokens, at the 3 to 5
# characters a token measured on two pages' text. A stopgap the user doesn't like but
# accepts as a place to start (the module's header says what would replace it).
PAGE_TEXT_CHARS = 300_000


def page_text(passages) -> str:
    """`passages`' words with each block's on a line of its own
    (`page_repair.lines`), cut at the last line that ends within `PAGE_TEXT_CHARS`,
    with a line saying how much was cut."""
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
    """Act on `answer` for each page `session_id` holds: put its asks On Me
    (`_ask`), make each stale passage's fix (`page_repair.fix`) and start the page's
    repair fork on the stale passages Leaf didn't fix (`repair`) while the session's
    turn is still the one `asked` names, and pass each other finding to the agent
    whatever turn has opened since, queueing a line for each for the agent's next
    step. Returns what it wrote, changed and told, the repair forks to start (`do`),
    and why it wrote no records if it didn't. Each page's diagnostics note what the
    fork named there and what came of it, with `run`."""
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
                    # After the fixes, so the repair's words leave out theirs.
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
    """Apply the turn-end fork's answer once the writer has written its asks'
    threads, as the hooks module reports the completion (`hooks.cmd_fork`): its
    `text`, a thread for each ask (`WRITTEN`), or why there is none (`failed`), with
    the fork's answer, the turn it read and its run in its `basis` (`writer`). Each
    ask takes the title and message of the thread that names it, keeping the fork's
    in `notes`, and an ask no thread names, or more than one, or every ask where the
    writer gave no text, reaches the agent as one it owes (`_ask`).
    The check's note holds the writer's usage and time (`writer`). The module's
    report after this step failed (`step_failed`) applies nothing and only notes why.
    Returns what Leaf wrote, changed and told, and a line for the module's debug
    log."""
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
    """The instruction starting the repair fork, a spawn fork of the session's
    conversation (`instructions.spawn_fork`), on the stale passages `items` of the page at
    `page_dir` (`page_repair.prompt`). Its report comes back with the findings, the turn
    the check read (`asked`) and the page's revision now, which the repair starts from
    (`repaired`)."""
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
    """What came of the repair fork `repair` started, as the hooks module reports it
    (`hooks.cmd_fork`): its `answer` (`REPAIRED`), or why there is none (`failed`),
    with its `usage` and `elapsed_ms`. Leaf activates the page's source as an agent's
    save is activated and queues for the agent's next step the words the page now
    reads differently than at the revision the repair started from
    (`page_repair.activated`), with what the repair fork says it left undone; where none do, each finding goes
    to the agent as the check found it (`_found`), with why. An answer that doesn't
    parse is quoted as the repair fork's account. Where this step failed (`step_failed`),
    the agent hears that the page may hold edits Leaf couldn't read, and the revision
    to compare it with. Returns what Leaf changed and told, and a line for the
    module's debug log."""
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
    """Each of `asks` put On Me as the agent's own in `page`, an open transaction,
    with the line telling the agent: the agent's message asking it, posted as the
    agent's `leaf thread` command posts its text, so the HTML in it draws
    (`drawn_markup`). A widget in it that asks, such as a choice (`threads.md`, "Ask
    for a pick"), asks the question, and otherwise the message asks it in words. Where Leaf refuses the message, as for HTML that doesn't validate or
    a picture the page hasn't got, nothing is posted for it: the record is None, and
    the line, which the agent owes, hands the agent the ask and why, so it asks the
    user itself. One that asks an earlier question `again` asks it in its
    thread (`ask_again`), which the message reopens if it was closed; any other opens
    a thread of its own. Where that thread still owes the user a reply, the question
    waits on the reply and is On Me again once it is given, so nothing is posted and
    the line, which the agent owes, says to give it. Where Leaf can't otherwise ask
    the question again, as where the id names no question, the ask is taken as one
    naming none."""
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
    """The message putting one ask On Me, and what Leaf noted beside it: in the
    thread of the question it asks `again` where Leaf can ask it there, and otherwise
    in a thread of its own, on `passage` where it names one. A refusal of its HTML
    reaches the caller from either thread (`_ask`)."""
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
    """The line passing one finding to the agent: when Leaf already activated
    `changes` for it, the words they changed and its summary (`page_repair.activated`);
    otherwise which turn the fork read, `current` where no turn has opened since, the
    transcript words it rests on so the agent can verify and act on it, for an
    `overtaken` thread the agent's guidance for repairing it, and `why` Leaf changed
    nothing where it says."""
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
        "\nYour guidance for it (defaults.md):\n"
        + instructions.reference_paragraph(
            "defaults.md", "The user comes back to a thread"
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
    """The thread putting one ask On Me as the agent's own in `page`, an open
    transaction, on `passage` where it names one, asking in words (`question`) where
    no widget in it asks, and what Leaf noted beside it, as `thread create --quote` notes where
    the page's files don't show `passage` once; refused as the agent's message is,
    where its HTML doesn't validate (`check_markup`)."""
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
    """The line handing the agent an ask Leaf didn't put On Me, which the agent owes,
    so it asks the user itself: the message Leaf refused and why, or, with `notes`,
    the fork's notes where the writer wrote no message, and why not."""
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
    """The line telling the agent that the question an ask names `again` waits on the
    agent's reply in its thread, which the agent owes, so Leaf asked nothing."""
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
    """The line telling the agent what Leaf put On Me as its own, where (a new
    thread, or the thread of the question `again` it asks again), what Leaf noted
    beside it (`found`), and whether a widget in it asks or the user's reply answers
    it."""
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
