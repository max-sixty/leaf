"""Thread writes and addressed response admission."""

import json
import shlex
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path
from typing import NamedTuple, Never
from urllib.parse import unquote

from leaf.agents.delivery import DeliveryRefused, record_pickup
from leaf.agents.presence import read_work
from leaf.agents.thread_titles import (
    fallback_title,
    title_event,
)
from leaf.base.event_reader import read_events
from leaf.base.files import (
    latest_revision,
    require_revision,
)
from leaf.base.findings import Finding, Rejected, element_at, note
from leaf.base.harness import message_identity
from leaf.base.leases import contract_writer
from leaf.base.refusals import Refused
from leaf.base.sessions import acting_turn
from leaf.log.event_log import new_event_id
from leaf.log.events import (
    active_summaries,
    build_threads,
    is_answer,
    settle,
    thread_structure,
    turn_message,
    withdrawn_ids,
)
from leaf.log.observation_log import acting_on
from leaf.log.projection import page_reading
from leaf.log.questions import questions_in_words
from leaf.log.thread_context import active_threads, thread_message, thread_names
from leaf.records.activity import answer_command
from leaf.records.authored_checks.admission import (
    check_markup,
    checked_text,
    logged_id,
    message_reading,
)
from leaf.records.authored_checks.source import (
    SourceCheck,
    dropped_quotes,
    moved_threads,
    source_advice,
)
from leaf.records.event_contracts import append_admitted, append_all_admitted
from leaf.records.tasks import ANSWER_REF, answer_ref, start_event, task_fields
from leaf.records.transaction import PageTransaction
from leaf.records.work import page_subject
from leaf.source.anchor_capture import Drawing, capture_anchor, drawn_part
from leaf.source.data import drawn_readings, read_data
from leaf.source.passages import collapse, drawn_markup
from leaf.source.question_sources import entry_asks
from leaf.source.reading import SourceReading
from leaf.source.registry.contract import matches_when
from leaf.source.registry.kernel import kinds_declaring, verb_writers
from leaf.source.revision_artifact import (
    RevisionArtifact,
    read_revision,
)
from leaf.source.structure import SourceDocument, shown_in
from leaf.source.vocabulary import require_registry

# The browser check a message's markup runs before it posts
# (`render_check.messages.message_check`): given the page, the kind of message and the
# markup, it raises `Rejected` where a widget in the markup doesn't draw. The render
# check stands above this module, so each write takes the check from its command, and
# a write given none posts the markup unrun, as on a host with no browser.
MessageCheck = Callable[[Path, str, str], None]


def _messages(events: list) -> dict[str, dict]:
    return {
        event["id"]: event
        for event in events
        if event["kind"] in kinds_declaring("message")
    }


def asking_widget(fragment, registry: dict) -> dict | None:
    """The first widget in a message's markup that waits on the user (`awaits`),
    which makes it the message's request for an answer."""
    return next(
        (
            rec
            for rec in fragment.lf_elements
            if entry_asks(registry.get(rec["tag"]) or {})
            and matches_when(rec["attrs"], registry[rec["tag"]]["awaits"].get("when"))
            and not shown_in(rec, registry)
        ),
        None,
    )


def _unknown_message(page_dir: Path, events: list, name: str) -> Never:
    held = logged_id(page_dir, read_work(page_dir, events), name)
    raise Rejected(
        [
            Finding(
                "unknown-comment",
                values={"name": name, "held": held, "known": sorted(_messages(events))},
            )
        ]
    )


def thread_addressed(page_dir: Path, events: list, name: str) -> tuple[str, str]:
    """The thread `name` names (`work.page_subject`), and the message a write into it
    names (`thread_context.thread_message`). Refuses a name that reaches no thread,
    with what the log holds it as instead, and a widget on the page."""
    subject = page_subject(page_dir, events, name)
    if subject is None:
        _unknown_message(page_dir, events, name)
    if subject["kind"] == "widget":
        raise Rejected([Finding("widget-not-thread", values={"name": name})])
    return subject["id"], thread_message(events, subject["id"], name)


def thread_named(page_dir: Path, events: list, name: str) -> str:
    """The id of the thread `name` reaches."""
    return thread_addressed(page_dir, events, name)[0]


def thread_of(page_dir: Path, message_id: str) -> str:
    """The thread a message sits in, for a command that has to name it back."""
    return thread_names(read_events(page_dir))[message_id]


def current_anchor(
    page_dir: Path,
    events: list,
    quote: str,
    element: str,
    part: str,
    revision: int | None = None,
    *,
    transaction=None,
) -> tuple[int, dict | None, Finding | None]:
    """Capture one optional target against the page's active reading: the revision,
    the anchor, and the note to give beside it (`anchor_capture.capture_anchor`)."""
    if revision is None:
        from leaf.records.revisioning import activate_source

        activation = activate_source(page_dir, transaction=transaction)
        if activation.error and (quote or element or part):
            raise Rejected(
                [
                    Finding(
                        "invalid-source",
                        values={"operation": "anchor", "error": activation.error},
                    )
                ]
            )
        revision = require_revision(page_dir)
    if not (quote or element or part):
        return revision, None, None

    reading = read_revision(page_dir, revision).under(require_registry(page_dir))
    return revision, *_capture_anchor(
        page_dir, events, reading, quote, element, part, revision
    )


def _capture_anchor(
    page_dir: Path,
    events: list,
    reading: SourceReading,
    quote: str,
    element: str,
    part: str,
    revision: int,
) -> tuple[dict, Finding | None]:
    """Capture a target against one exact document reading, with its note."""
    page = page_reading(reading, events, revision)

    def drawn(elements: set[str]) -> dict:
        return drawn_readings(page_dir, page.document, page.registry, elements)

    try:
        return capture_anchor(
            page.document,
            page.registry,
            quote,
            element,
            part=part,
            **page.logged_words,
            drawn=drawn,
        )
    except ValueError as err:
        held = (
            logged_id(page_dir, read_work(page_dir, events), element)
            if element
            else None
        )
        raise Rejected(
            [
                Finding(
                    "unanchorable",
                    values={"revision": revision, "error": str(err), "held": held},
                )
            ]
        ) from err


# How a message names the page's render reading as the drawing that read its visuals
# (`anchor_capture.Drawing`).
LAST_CHECKED = "when the page was last checked"


class UndrawnPart(Exception):
    """A `--part` in a visual that no render reading of `revision` (`digest`), with
    the page's data as it stands, read (`render_reading`), which a caller may learn by
    drawing the page (`render_check.drawn_anchor.drawn_visuals`). `document` and
    `artifact` are set when `revision` is a candidate revision not yet activated
    (`post_reply` with edited `index.html`)."""

    def __init__(
        self,
        page_dir: Path,
        revision: int,
        digest: str,
        *,
        document: SourceDocument | None = None,
        artifact: RevisionArtifact | None = None,
    ):
        super().__init__(f"no render reading of revision r{revision} read the visual")
        self.page_dir = page_dir
        self.revision = revision
        self.digest = digest
        self.document = document
        self.artifact = artifact


class Drawn(NamedTuple):
    """What the page drew of `revision` (`digest`) in a browser, where the files
    couldn't settle a `--part` (`render_check.drawn_anchor`): the `drawing` of the
    page's visuals the part is checked against."""

    revision: int
    digest: str
    drawing: Drawing


def _drawn_part(
    page_dir: Path,
    revision: int,
    element: str,
    part: str,
    drawn: Drawn | None,
    *,
    checked: SourceCheck | None = None,
) -> Finding | None:
    """What the page drew says of a thread on `part` in the visual `element` of
    `revision` (`anchor_capture.drawn_part`), as `drawn` read the page (matching both
    `revision` and content `digest`), or else as the page's render reading or visual
    cache of `revision` with the data the page holds now read it. Raises `UndrawnPart`
    where neither read the visual, and refuses a part the page would show nowhere as a
    capture refuses its target."""
    if checked is not None and not checked.revision.unchanged:
        assert checked.artifact is not None
        registry = checked.reading.registry
        digest = checked.artifact.digest
        candidate_doc = checked.reading.document
        candidate_artifact = checked.artifact
    else:
        stored = read_revision(page_dir, revision)
        registry = stored.registry
        digest = stored.digest
        candidate_doc = None
        candidate_artifact = None
    if drawn is not None and (drawn.revision, drawn.digest) == (revision, digest):
        drawing = drawn.drawing
    else:
        from leaf.records.render_reading import drawn_visuals

        data = read_data(page_dir, registry)
        visuals = drawn_visuals(page_dir, digest, data["version"])
        if element not in visuals:
            raise UndrawnPart(
                page_dir,
                revision,
                digest,
                document=candidate_doc,
                artifact=candidate_artifact,
            )
        drawing = Drawing(visuals, LAST_CHECKED)
    try:
        return drawn_part(element, part, drawing)
    except ValueError as err:
        raise Rejected(
            [
                Finding(
                    "unanchorable",
                    values={"revision": revision, "error": str(err), "held": None},
                )
            ]
        ) from err


@contract_writer
def cmd_comment(
    page_dir: Path,
    quote: str,
    element: str,
    part: str,
    text,
    *,
    title: str | None = None,
    question: bool = False,
    parent_task: str | None = None,
    drawn: Drawn | None = None,
    check: MessageCheck | None = None,
) -> dict:
    """Open a thread, as the user's own comments do: on a passage where --quote or
    --element points at one, and on the page as a whole where neither does — the same
    anchorless shape the browser's general box posts, which is where a question about
    the work rather than a passage belongs. An anchor is captured against the active
    revision they are looking at and read as they see it: a slot
    their decision retired is off the page, and a draft they edited holds their words,
    so a quote is met here the way it would land there, and a `--part` is checked
    against what the page drew (`anchor_capture.drawn_part`). A quote is stored as
    given, and the record carries the note on where the page shows it where the file's
    reading doesn't find its words once (`unplaced-quote`). `parent_task` names the own
    task the question it asks is a step of (`goals`).

    A part in a visual no render reading of the revision read needs the drawn page,
    which the command draws and passes back as `drawn` (`render_check.drawn_anchor`),
    since the render check stands above this module; until then it is raised as
    `UndrawnPart`. For the same reason the command passes `check`, which runs the
    message's HTML before the page lease is taken."""
    title = collapse(title) if title is not None else None
    body = checked_text(page_dir, text, html=True)
    if check is not None and (markup := drawn_markup(body)):
        check(page_dir, "comment", markup)
    from leaf.records.revisioning import check_ahead

    check_ahead(page_dir)
    with PageTransaction(page_dir) as page:
        record, found = open_thread(
            page_dir,
            page,
            body,
            quote,
            element,
            part,
            title=title,
            question=question,
            parent_task=parent_task,
            drawn=drawn,
        )
    note(*found)
    return record


def open_thread(
    page_dir: Path,
    page: PageTransaction,
    body: str,
    quote: str = "",
    element: str = "",
    part: str = "",
    *,
    title: str | None = None,
    question: bool = False,
    parent_task: str | None = None,
    identity: dict | None = None,
    drawn: Drawn | None = None,
) -> tuple[dict, list[Finding]]:
    """The agent's thread opened in `page`, an open transaction, as `cmd_comment`
    describes, from a `body` already checked (`checked_text`), and the notes to give
    beside it; `identity` names the agent and session where the writer isn't the
    agent's own process, as Leaf's turn-end check is
    (`turn_end_check.apply_answer`). `drawn` is what
    the page drew of the revision the command's first attempt read, where the files
    couldn't settle a part (`render_check.drawn_anchor`)."""
    events = page.events
    revision, anchor, quoted = current_anchor(
        page_dir,
        events,
        quote,
        element,
        part,
        None if drawn is None else drawn.revision,
        transaction=page,
    )
    placed = _drawn_part(page_dir, revision, element, part, drawn) if part else None
    asking = None
    if markup := drawn_markup(body):
        reading = message_reading(page_dir, revision)
        fragment = check_markup(page_dir, "comment", markup, events, reading=reading)
        asking = asking_widget(fragment, reading.registry)
    event = {
        "kind": "comment",
        "author": "agent",
        **(identity or {}),
        "revision": revision,
        "text": body,
    }
    if question and asking is None:
        event["question"] = True
    if parent_task is not None:
        event["parent_task"] = parent_task
    if anchor:
        event["anchor"] = anchor
    if title is not None:
        event["title"] = title
    record = append_admitted(page, event)[0]
    # The caller says them once the message stands, which a later gate could still
    # refuse.
    return record, [found for found in (placed, quoted) if found]


class OwedAnswer(Exception):
    """A question asked again in a thread that still owes the user a reply: the
    question waits on that reply, after which it is the user's again
    (`questions`). Its words say how to give the reply."""


def ask_again(
    page: PageTransaction, question: str, body: str, identity: dict
) -> dict | None:
    """The agent's message asking `question` (`message:<id>`, or the bare id) again in
    its thread in `page`, an open transaction, from a `body` already checked; like
    a message that asks, it reopens the thread if it was resolved. Where its HTML holds a widget that asks, such as a
    choice, the message asks with it. Otherwise it asks in words: a question first
    asked in words stands open on it under its own id, as `leaf thread reply <page>
    <message> --question <question>` posts it, and one a widget asked is asked
    anew, as `--question` alone posts it. None where `question` names no question
    asked in its thread (`thread_questions`). `OwedAnswer` where the thread owes the
    user a reply, which the question waits on. Refused, as an agent's reply is, where
    its HTML doesn't validate (`check_markup`)."""
    message = question.removeprefix("message:")
    name = f"message:{message}"
    try:
        addressed = _resolve_address(page, {"parent": message}, REFUSE, False)
    except Rejected:
        return None
    assert addressed is not None
    for found in addressed.advice:
        if found.code == "owed-response":
            raise OwedAnswer(str(found))
    registry = require_registry(page.page_dir)
    asked = thread_questions(page.events, addressed.thread, registry)
    if name not in asked:
        return None
    widget = markup_asks(drawn_markup(body), registry)
    return _compose_and_append(
        page,
        addressed,
        identity,
        {"text": body},
        attempt=None,
        failure=None,
        validate_source=False,
        task_spec=None,
        explicit_question=False if widget else ([name] if asked[name] else True),
        ephemeral=False,
        quote="",
        element="",
        part="",
        detach=False,
        choices_owed=False,
        resolve=False,
        running=None,
        drawn=None,
    )[0]


def markup_asks(markup: str, registry: dict) -> bool:
    """Whether the markup a message draws (`drawn_markup`) holds a widget that asks
    (`asking_widget`), which asks in place of words."""
    return bool(markup) and bool(asking_widget(SourceDocument(markup), registry))


def widget_asks(fragment: SourceDocument | None, registry: dict) -> bool:
    """Whether a message's HTML as it now reads (`thread_structure`) holds a widget
    that asks (`asking_widget`), a question `widget_question` names."""
    return fragment is not None and bool(asking_widget(fragment, registry))


def widget_question(message: str) -> str:
    """The id that names the question a widget in message `message` asks, which
    `ask_again` takes."""
    return f"message:{message}"


def thread_questions(events: list, thread: str, registry: dict) -> dict[str, bool]:
    """The questions `thread`'s messages ask, each by the id that names it, and
    whether it was asked in words (`questions.questions_in_words`) rather than by a
    widget (`widget_asks`)."""
    names = thread_names(events)
    asked = dict.fromkeys(questions_in_words(events, names, thread), True)
    for message, fragment in thread_structure(events).fragments.items():
        if names.get(message) == thread and widget_asks(fragment, registry):
            asked[widget_question(message)] = False
    return asked


def _answer_turns(thread: dict, responds: str):
    return (
        turn
        for turn in thread["turns"]
        if is_answer(turn) and turn["responds"] == responds
    )


def successful_replies(events: list[dict], responds: str) -> list[dict]:
    """Agent answers to the exact input `responds` (`events.is_answer`), in log
    order, folded through `events.build_threads` so edits appear in `text`. Quiet
    `no_reply` settlements stay included from `thread["turns"]`."""
    replies: list[dict] = []
    for thread in build_threads(events, {}).values():
        folded = {message["id"]: message for message in thread["msgs"]}
        replies.extend(
            folded.get(turn["id"], turn) for turn in _answer_turns(thread, responds)
        )
    return replies


@dataclass(frozen=True)
class Refuse:
    """An ordinary writer's settlement: a write at a reference that no longer names its
    thread's newest standing input is refused, with the command that answers the
    thread instead (`post_reply`)."""


@dataclass(frozen=True)
class OwedOnly:
    """A writer that answers only what is still owed: a harness's failure answer,
    or the progress message a line fork of the agent's conversation posts (`forks`).
    An update that no longer owes an answer takes none. With `fence`, the writer
    writes only while `fence` holds of the page under the lock its append takes, as
    a line goes in only while its round still awaits it. An `OwedOnly` writer's
    progress, such as a line fork's progress message, takes nothing in hand: its
    writer is not the turn that will answer, and a start would read as that turn's,
    renewing it and holding the update at Working before the session has it."""

    fence: Callable[[PageTransaction], bool] | None = None


Settlement = Refuse | OwedOnly
REFUSE = Refuse()


class _Address(NamedTuple):
    """Where a reply goes once its address has been checked against the log."""

    parent: str
    thread: str
    responds: str | None
    # The update a progress message takes in hand, if it owes one.
    in_hand: str | None
    # What the command notes beside the reply once it is in.
    advice: tuple[Finding, ...] = ()
    # Widget question ids on the agent before this reply.
    gated_decisions: tuple[str, ...] = ()


def _gate_command(page_dir: Path, record: dict, returned: list[str]) -> str:
    """The `leaf task status` command that keeps `returned` off On Me under the task
    `record` opened, preserving any gates `record` already carries."""
    spec = record["task"]
    status = spec.get("state") or "waiting"
    parts = ["leaf", "task", "status", str(page_dir), record["id"], status]
    if status == "on_hold":
        parts.extend(["--text", spec["waiting_on"]])
    for target in (*(spec.get("gates") or ()), *returned):
        parts.extend(["--gates", target])
    return shlex.join(parts)


@contract_writer
def post_reply(
    page_dir: Path,
    address: dict,
    text,
    *,
    emoji: str | None = None,
    done: bool = False,
    no_reply: bool = False,
    settlement: Settlement = REFUSE,
    attempt: str | None = None,
    identity: dict | None = None,
    claimed_session: str | None = None,
    failure: str | None = None,
    validate_source: bool = False,
    task: str | None = None,
    task_state: str | None = None,
    waiting_on: str | None = None,
    gates: Sequence[str] | None = None,
    running: str | None = None,
    resolve: bool = False,
    question: bool | list[str] = False,
    parent_task: str | None = None,
    ephemeral: bool = False,
    quote: str = "",
    element: str = "",
    part: str = "",
    detach: bool = False,
    choices_owed: bool = False,
    drawn: Drawn | None = None,
    check: MessageCheck | None = None,
) -> dict | None:
    """Post one complete threaded reply, optionally moving or detaching its anchor;
    the appended record, or the earlier reply a repeated `attempt` names, or none
    when `settlement` leaves nothing to write.

    ``address`` takes the fields of an answer address (`answer_address`):
    ``responds`` fences an answer to that exact current task, and ``parent``
    names the message it threads under (`tasks.answer_address`). ``parent``
    alone posts a new agent message, and the event then carries no ``responds``: it
    answers nothing, so an answer its thread owes stays owed, which the command
    notes beside it (`owed-response`). ``ref`` fences it to the page owner that was
    given the reference.

    A ``responds`` that no longer names its thread's newest standing input refuses
    the write, which would mark input the agent never read answered
    (`superseded-reply`); that is the one check (`_resolve_address`). At the newest input, a write goes in
    whether or not that input is still owed, and answers it only where it is. So
    progress after an answer takes in hand the newest still-open task an earlier
    answer there opened, and `--task` and then `--done` on one reference both go in.

    ``done`` is the agent's word that the reply leaves nothing owed. Where the thread
    was already answered, the reply may deliver a task the agent has open there, which
    no reply ends, so each is noted with the `leaf task status ... done` that ends it
    (`open-own-task`). With ``parent`` alone it is refused in a thread that owes an
    answer (`done-while-owed`), before the user reads a message the agent would have to
    send again as the answer.

    A repeated ``attempt`` returns the reply it appended, matched by kind,
    progress, failure answer or answer, and answer address rather than by the
    append door's payload identity; a CLI answer's key covers its whole write
    (`post_answer`).

    ``emoji`` posts the reply as one emoji in place of ``text``, which is then None: a
    reaction, which answers and declares what it leaves as words do (`events.md`,
    "Reactions").

    ``no_reply`` settles an update's task quietly with no visible message, no unread
    state, and no reopen of a closed thread; it requires an update the agent owes at
    the reference and carries no text, emoji, task, question, or anchor move.

    ``failure`` records a harness-owned failure code alongside its presentation text;
    ordinary agent answers omit it.

    ``claimed_session`` names the session Leaf writes for, as a line fork's working
    message or a harness's failure answer: Leaf's own write, which goes in as the
    claimant's and says nothing beside it.

    ``check`` runs the reply's HTML before the page lease is taken
    (`MessageCheck`).

    ``task`` titles work the reply owes and does not deliver: the reply opens that
    task on its thread, under the reply's own id (`tasks.own_task_reading`), so
    the user's message is answered and the work stays on the agent in one write.
    ``waiting_on`` names what that work waits on (`tasks`).
    ``gates`` names widget question ids (`widget:<id>`) gated off On Me
    until the task ends. ``running`` starts the newly opened task atomically
    in the same transaction with that status line. ``parent_task`` names the own task
    that this one, or the question the reply asks, is a step of (`goals`).

    ``resolve`` appends a `resolve` event in the same transaction (refused with
    `--question`, `--task`, `--ephemeral`, or an asking widget).

    ``choices_owed`` makes the agent's own command owe the choices only the agent can
    make about the thread it writes in (`_compose_and_append`): Leaf's own writes,
    such as a line fork's progress message, owe none.

    ``drawn`` is what the page drew of the revision the command's first attempt read,
    where the files couldn't settle a `--part` (`render_check.drawn_anchor`).

    ``ephemeral`` posts progress at the same answer address without answering it.
    It remains content, and cannot carry a question, a task, widgets, failure or
    relocation. Progress on work the agent owes says what it has in hand, so it also
    takes that work in hand with its text as the line (`tasks.start_reading`), which is
    why that text is one line: the update it addresses while that is owed, or else the
    task an answer opened, addressed by the update the answer answered or by the
    task's own message. The work reads Working beside its thread and in the page's
    status, so the user's message gets the agent's first words and its status line
    from one write, and an own task's thread and On <agent> row show the line its work
    runs under. An `OwedOnly` writer's progress takes nothing in hand.
    """
    if running is not None and task is None:
        raise ValueError("running requires task")
    task_spec = {"title": collapse(task)} if task is not None else {}
    task_spec.update(task_fields(task_state, waiting_on, gates))
    if not no_reply and emoji is None:
        text = checked_text(page_dir, text, html=True)
        if check is not None and (markup := drawn_markup(text)):
            check(page_dir, "reply", markup)
    posting_identity = message_identity() if identity is None else identity
    if validate_source and not ephemeral and failure is None:
        from leaf.records.revisioning import check_ahead

        check_ahead(page_dir)
    with PageTransaction(page_dir) as page:
        if claimed_session is not None:
            claim = page.claim_of(claimed_session)
            if claim is None:
                raise DeliveryRefused(
                    f"page is no longer claimed by session {claimed_session!r}"
                )
            posting_identity = {"agent": claim["agent"], "session": claim["id"]}
        reference = address.get("ref")
        if reference is not None and reference != answer_ref(
            page_dir, address["responds"], page.delivery_owner
        ):
            raise DeliveryRefused("response page claim no longer matches its delivery")
        if attempt is not None and (
            repeated := _repeated_reply(
                page.events,
                attempt,
                address,
                ephemeral,
                failure is not None,
                no_reply,
            )
        ):
            return repeated
        addressed = _resolve_address(
            page,
            address,
            settlement,
            ephemeral,
            done=done or no_reply,
        )
        if addressed is None:
            return None
        record, activated = _compose_and_append(
            page,
            addressed,
            posting_identity,
            (
                {"no_reply": True}
                if no_reply
                else {"emoji": emoji}
                if emoji is not None
                else {"text": text}
            ),
            attempt=attempt,
            failure=failure,
            validate_source=validate_source,
            task_spec=task_spec,
            explicit_question=question,
            parent_task=parent_task,
            ephemeral=ephemeral,
            quote=quote,
            element=element,
            part=part,
            detach=detach,
            choices_owed=choices_owed,
            resolve=resolve,
            running=running,
            drawn=drawn,
        )
        returned: list[str] = []
        if claimed_session is None and task_spec and addressed.gated_decisions:
            after = read_work(page_dir, page.events)
            returned = [
                item["id"]
                for item in after.durable.questions["all"]
                if item["id"] in addressed.gated_decisions
                and item["next_actor"] == "user"
            ]
    if claimed_session is None:
        note(*addressed.advice)
        if returned:
            note(
                Finding(
                    "decision-returned-to-on-me",
                    values={
                        "decisions": ", ".join(returned),
                        "task": record["id"],
                        "command": _gate_command(page_dir, record, returned),
                    },
                )
            )
        if record.get("unannounced") and not resolve:
            # The agent may not have heard of the user's resolve, and what it just
            # said may be news they would want to stop for, which only it can judge.
            note(
                Finding(
                    "stays-closed",
                    values={
                        "thread": addressed.thread,
                        "command": f"leaf thread reopen {page_dir} {record['id']}",
                    },
                )
            )
    if activated is not None:
        # Read apart from the page lease, so the user's page sees the reply at once.
        note(*_revision_advice(page_dir, activated, record.get("responds")))
    return record


class _Activated(NamedTuple):
    """A successful reply's checked activation: its preceding log, the revision,
    the source check, and the thread whose place the reply settles itself, by moving
    or resolving it, if it does."""

    events: list
    revision: int
    checked: SourceCheck
    settled_thread: str | None


def _revision_advice(
    page_dir: Path, activated: _Activated, responds: str | None
) -> list[Finding]:
    """What `page check` would advise on the revisions activated since the agent's
    last successful reply, which the first successful reply on a revision reports
    beside its result. Failure reports can name the active revision without checking
    source, so they neither emit nor consume advice. Progress carries no revision: it
    cannot include markup or move a thread.

    A successful reply activates the source it checked, so a revision that answers a
    message needs no check before its reply. It names, other than the thread whose
    place it settles itself, the threads those revisions moved
    (`authored_checks.source.moved_threads`), and, on every reply, since a change to
    data makes no revision, those whose data dropped their words
    (`source.dropped_quotes`).

    A reply that answers the update `responds` also lists the lines the page has gained
    since the later of that update and the agent's last reply (`new-words`). A later
    message that corrects the answer answers nothing, so it brings no second list."""
    events, checked = activated.events, activated.checked
    last = max(
        (
            event.get("revision", 0)
            for event in events
            if event["kind"] == "reply"
            and event["author"] == "agent"
            and "failure" not in event
        ),
        default=0,
    )
    fresh = activated.revision > last
    placements = [
        finding
        for finding in (
            *(moved_threads(page_dir, events, last, checked) if fresh else ()),
            *dropped_quotes(page_dir, events, checked),
        )
        if finding.values["thread"] != activated.settled_thread
    ]
    if not fresh:
        return placements
    advice = [*placements, *source_advice(page_dir, checked)]
    asked = next(
        (event.get("revision", 0) for event in events if event["id"] == responds), 0
    )
    since = max(last, asked)
    if (
        asked
        and since < activated.revision
        and (gained := _gained_lines(page_dir, events, since, activated.revision))
    ):
        advice.append(Finding("new-words", values={"lines": gained}))
    return advice


def _gained_lines(page_dir: Path, events: list, since: int, revision: int) -> list[str]:
    from leaf.agents.page_repair import lines, reading

    before, now = (
        lines(reading(page_dir, events, shown).passages()).split("\n")
        for shown in (since, revision)
    )
    kept = set(before)
    return [line.strip() for line in now if line.strip() and line not in kept]


def _repeated_reply(
    events: list,
    attempt: str,
    address: dict,
    ephemeral: bool,
    failed: bool,
    no_reply: bool = False,
) -> dict | None:
    """The reply an earlier write with this `attempt` appended, or None; refuses an
    attempt that named another kind of write, progress, a failure answer, a quiet
    settlement and an answer each being their own, or a write that answered another
    update."""
    existing = next(
        (event for event in events if event.get("attempt") == attempt), None
    )
    if existing is None:
        return None
    parent, responds = address.get("parent"), address.get("responds")
    if (
        existing["kind"] != "reply"
        or bool(existing.get("ephemeral")) != ephemeral
        or ("failure" in existing) != failed
        or bool(existing.get("no_reply")) != no_reply
        or (parent is not None and existing["parent"] != parent)
        # Progress, and an answer after one that opened a task, answer nothing.
        or existing.get("responds") not in (None, responds)
    ):
        raise Rejected([Finding("attempt-conflict", values={"attempt": attempt})])
    return existing


def _resolve_address(
    page: PageTransaction,
    address: dict,
    settlement: Settlement,
    ephemeral: bool,
    done: bool = False,
) -> _Address | None:
    """Check `address` against the thread it writes to; where the reply goes and what
    the command notes beside it, or None where `settlement` says to write nothing.
    `done` says the agent declared that it leaves nothing owed (`post_reply`).

    A write at a reference goes in only while the input it names is its thread's
    newest standing input, answered or not (`workflows.Handover`), and an answer then
    settles every input up to there (`events.settle`). Any other is refused
    (`superseded-reply`): the user has added to the thread or taken that input back
    since, and the agent writes again once it has read the thread as it stands. An
    `OwedOnly` writer writes nothing instead. That is the one check on what a reply answers: a
    second reply at the newest reference goes in like the first, answering nothing
    new."""

    page_dir, events = page.page_dir, page.events
    parent, responds = address.get("parent"), address.get("responds")
    work = read_work(page_dir, events)
    expected = work.answer_by_input.get(responds)
    owed = expected is not None and expected["kind"] == "reply"
    if responds is not None and parent is None:
        if not owed:
            # Only an `OwedOnly` writer addresses an update by `responds` alone; every other
            # writer names the reply's parent (`tasks.answer_address`).
            assert isinstance(settlement, OwedOnly)
            return None
        assert expected is not None
        parent = expected["parent"]
    assert parent is not None
    thread_id, parent = thread_addressed(page_dir, events, parent)
    # Progress on the message that opened a task still open takes it in hand.
    in_hand = (
        address["parent"]
        if responds is None
        and ephemeral
        and not isinstance(settlement, OwedOnly)
        and any(
            task["id"] == address["parent"] for task in work.durable.log.open_own_tasks
        )
        else None
    )
    answers = None if ephemeral else responds
    advice: list[Finding] = []
    if responds is not None:
        thread = work.durable.threads.get(thread_id)
        places = settle(thread).places if thread else {}
        place = places.get(responds)
        newest = work.durable.newest_inputs.get(thread_id)
        if thread is None or place is None or place != newest:
            if isinstance(settlement, OwedOnly):
                return None
            owed_here = work.reply_owed(thread_id)
            held = (
                f"{answer_command(owed_here, page_dir)} answers the thread"
                if owed_here is not None
                else "nothing in it is owed now, and"
                f" `leaf thread reply {page_dir} {thread_id}` posts into it"
            )
            found = {"event": responds, "held": held}
            raise Rejected([Finding("superseded-reply", values=found)])
        if isinstance(settlement, OwedOnly) and not owed:
            return None
        # An answer since this input settled it if it named this input or a
        # later one. A failure leaves the reference open to a successful answer.
        if any(
            is_answer(turn)
            and turn["seq"] > place
            and places.get(turn["responds"], -1) >= place
            for turn in thread["turns"]
        ):
            answers = None
            if ephemeral:
                # Progress takes in hand the newest task still open that an earlier
                # answer at this reference opened.
                opened = {turn["id"] for turn in _answer_turns(thread, responds)}
                for task in work.durable.log.open_own_tasks:
                    if task["id"] in opened:
                        in_hand = task["id"]
        elif ephemeral and owed and not isinstance(settlement, OwedOnly):
            in_hand = responds
    if done and answers is None:
        # Said where the thread was already answered, `--done` is about the work the
        # agent still had open there, which a reply doesn't end.
        advice += [
            Finding(
                "open-own-task",
                values={
                    "page": str(page_dir),
                    "task": task["id"],
                    "title": task["prompt"]["text"],
                },
            )
            for task in work.durable.log.open_own_tasks
            if task["thread"] == thread_id
        ]
    if answers is None and not (ephemeral and responds):
        # A message that answers nothing, other than progress on an update, leaves
        # what its thread owes owed.
        owed = work.reply_owed(thread_id)
        if owed is not None:
            found = {"thread": thread_id, "answer": answer_command(owed, page_dir)}
            if done:
                raise Rejected([Finding("done-while-owed", values=found)])
            advice.append(Finding("owed-response", values=found))
    if (
        isinstance(settlement, OwedOnly)
        and settlement.fence is not None
        and not settlement.fence(page)
    ):
        return None
    gated_decisions = (
        tuple(
            item["id"]
            for item in work.durable.questions["all"]
            if item["source"]["kind"] == "widget" and item["next_actor"] == "agent"
        )
        if answers is not None
        else ()
    )
    return _Address(parent, thread_id, answers, in_hand, tuple(advice), gated_decisions)


def _compose_and_append(
    page: PageTransaction,
    address: _Address,
    posting_identity: dict,
    said: dict,
    *,
    attempt: str | None,
    failure: str | None,
    validate_source: bool,
    task_spec: dict | None,
    explicit_question: bool | list[str],
    ephemeral: bool,
    quote: str,
    element: str,
    part: str,
    detach: bool,
    choices_owed: bool,
    parent_task: str | None = None,
    resolve: bool = False,
    running: str | None = None,
    drawn: Drawn | None = None,
) -> tuple[dict, "_Activated | None"]:
    """Check the reply's content (`drawn_markup`) against the page, compose its event
    and append it at `address`. `said` is what the reply says: its `text`, its
    `emoji`, or `{"no_reply": True}` for a quiet settlement. Successful replies activate
    the saved source when `validate_source` requests it. Progress and failure reports
    use the active revision; detaching still checks the saved source. Return the
    appended record and any checked activation for `_revision_advice` to read.

    `task_spec` holds the fields of the task the reply opens, its `title` and any
    `waiting_on`, which the event carries as they are. When `running` is set, a `start`
    event taking the newly opened task in hand lands atomically with the reply; when
    `resolve` is True, a `resolve` event closes the thread atomically with the reply.

    `choices_owed` refuses a reply that leaves unmade a choice only the agent can
    make:

    - a place, in an open thread a revision moved to its element and nothing has
      placed since (`rewritten-anchor`, `source.moved_threads`), whether the move is
      in the log or the revision this reply activates makes it. The user asked for
      the thread to follow its words: only the agent knows what its rewrite did with
      them, and its reply in the thread usually follows the move within seconds. A
      thread a revision detached owes nothing, since `--detach` would leave it where
      it stands. Nor does progress, a reaction or a quiet settlement, none of
      which can move a thread.

    Any non-ephemeral reply (including `--no-reply`, excluding failure answers) into a
    thread that still has no title stamps a deterministic fallback title
    (`thread_titles.fallback_title`) atomically on the reply event."""
    page_dir, events = page.page_dir, page.events
    parent, thread_id, responds, in_hand, _advice, _gated = address
    markup = drawn_markup(said["text"]) if "text" in said else ""
    event = {
        "kind": "reply",
        "author": "agent",
        **posting_identity,
        "parent": parent,
        **said,
        **({"responds": responds} if responds is not None else {}),
    }
    opening = _messages(events)[thread_id]
    # Admission refuses a reply whose thread is taken back, so where the thread is
    # gone from the reading there is nothing to say of it.
    before = active_threads(page_dir, events).get(thread_id)
    moving = bool(quote or element or part)
    widget = bool(markup) and bool(SourceDocument(markup).lf_elements)
    quiet = bool(said.get("no_reply"))
    if quiet and responds is None:
        raise Rejected([Finding("no-reply-nothing-owed", values={"thread": thread_id})])
    if ephemeral and (
        task_spec or explicit_question or widget or failure or moving or detach
    ):
        raise Rejected([Finding("ephemeral-content")])
    if resolve and (ephemeral or task_spec or explicit_question):
        raise Rejected([Finding("resolve-with-open-work")])
    if detach and moving:
        raise Rejected([Finding("detach-with-target")])
    relocating = moving or detach
    if relocating and opening.get("holds"):
        raise Rejected([Finding("held-anchor", values={"thread": thread_id})])
    owed: list[Finding] = []
    if detach:
        # A thread the user took back whole is gone from the reading, and the
        # append door refuses a reply into it (`withdrawn-parent`).
        if before is not None and before["anchor"] is None:
            # Already where --detach would put it: activating the edit that removed
            # the passage, which any tab's poll may do first, detached it. The reply
            # lands without a transition, so the thread keeps the anchor it left.
            detach = relocating = False
    reply_revision = None
    prospective_anchor = None
    checked = None
    if (validate_source and not ephemeral and failure is None) or detach:
        from leaf.records.revision_activation import planned_activation
        from leaf.records.revisioning import checked_source

        _source, checked = checked_source(page_dir)
        if checked.errors:
            raise Rejected(
                [
                    Finding(
                        "invalid-source",
                        values={
                            "operation": "reply" if validate_source else "detach",
                            "error": "; ".join(map(str, checked.errors)),
                        },
                    )
                ]
            )
        if choices_owed and not relocating and "text" in said:
            # A reply that places its thread wins over the move its revision makes, so
            # only one that gives no place can owe one.
            owed += [
                Finding("rewritten-anchor", values=moved.values)
                for moved in moved_threads(page_dir, events, 0, checked)
                if moved.values["thread"] == thread_id
                and moved.values["element"] is not None
            ]
        reply_revision = planned_activation(page_dir, checked).revision
        assert reply_revision is not None
        if moving:
            prospective_anchor = _capture_anchor(
                page_dir,
                events,
                checked.reading,
                quote,
                element,
                part,
                reply_revision,
            )
    if owed:
        raise Rejected(owed)
    quoted = None
    if prospective_anchor is not None:
        revision, (anchor, quoted) = reply_revision, prospective_anchor
    elif moving:
        revision, anchor, quoted = current_anchor(
            page_dir,
            events,
            quote,
            element,
            part,
            revision=require_revision(page_dir)
            if failure is not None
            else (reply_revision if drawn is None else drawn.revision),
            transaction=page,
        )
    elif detach:
        revision, anchor = reply_revision, None
    else:
        revision, anchor = None, None
    if relocating or markup:
        revision = revision or latest_revision(page_dir)
    placed = (
        _drawn_part(page_dir, revision, element, part, drawn, checked=checked)
        if part and revision is not None
        else None
    )
    if markup:
        # Every route that activates the saved source has activated or planned it by
        # now, so the markup is checked under the reading the reply is stored with.
        reading = (
            checked.reading
            if checked is not None
            else message_reading(page_dir, revision)
        )
        fragment = check_markup(
            page_dir,
            "reply",
            markup,
            events,
            reading=reading,
            thread=thread_id,
        )
    asking = asking_widget(fragment, reading.registry) if markup else None
    if resolve and asking is not None:
        raise Rejected([Finding("resolve-with-open-work")])
    # Bare `--question` (`True`) hands the turn to the user: an asking widget in the
    # message owns the On Me item when present, and `question: true` does when absent.
    # Explicit prior question IDs (`list[str]`) always stand alongside any widget.
    effective_question: bool | list[str] = (
        False
        if (asking is not None and explicit_question is True)
        else explicit_question
    )
    unannounced = (
        not quiet
        and before is not None
        and _goes_in_unannounced(before, asks=bool(effective_question or asking))
        and not ephemeral
        and failure is None
    )
    if unannounced:
        event["unannounced"] = True
    if ephemeral:
        event["ephemeral"] = True
    if in_hand is not None:
        event["start"] = {"item": in_hand}

    # The turn the reply's command acts in, which names the start it carries
    # (`tasks.start_reading`) and ties an unstarted step to its generation
    # (`activity.start_holds`).
    if turn := acting_turn(posting_identity.get("session")):
        event["turn"] = turn
    if effective_question:
        event["question"] = effective_question
    if task_spec:
        event["task"] = task_spec
    if parent_task is not None:
        event["parent_task"] = parent_task
    if attempt is not None:
        event["attempt"] = attempt
    if failure is not None:
        event["failure"] = failure
    if relocating or markup:
        event["revision"] = revision
    if relocating:
        event["anchor"] = anchor
    if (
        not ephemeral
        and failure is None
        and before is not None
        and before["title"] is None
        and (fallback := fallback_title(before)) is not None
    ):
        event["title"] = fallback
    follow: list[dict] = []
    if running is not None:
        reply_id = new_event_id(events)
        event["id"] = reply_id
        follow.append(start_event(reply_id, running, posting_identity))
    if resolve:
        follow.append(
            {
                "kind": "resolve",
                "author": "agent",
                **posting_identity,
                "thread": thread_id,
            }
        )
    activated = None
    if checked is not None:
        from leaf.records.revision_activation import activate_checked_event

        record = activate_checked_event(page, checked, event, follow=follow)
        if failure is None:
            activated = _Activated(
                events,
                record["revision"],
                checked,
                thread_id if relocating or resolve else None,
            )
    elif follow:
        record, *_ = append_all_admitted(page, [event, *follow])
    else:
        record, _ = append_admitted(page, event)
    # Said once the message stands, which a later gate could still refuse.
    note(*(found for found in (placed, quoted) if found))
    return record, activated


def _goes_in_unannounced(thread: dict, *, asks: bool) -> bool:
    """Whether the agent's message goes into `thread` without reopening it, which
    the reply records as `unannounced` (`events.build_threads`): the user resolved
    the thread and it has not reopened since, whatever closed it after, and the
    message asks them nothing, in words or with a widget.

    A thread the user resolved stays off their list until someone reopens it. The
    user chose that: they end most threads with a last word and then Resolve, which
    means they are done with the thread and not that they took the word back, so
    the request stays owed (`events.updates_to_answer`) and its answer, like the result of
    work the agent opened a task for, brings nothing back to their list.

    The user also chose that bringing the thread back is the agent's call
    (`skills/leaf/SOUL.md`, "Let the agent decide"), which it makes with `cmd_reopen`,
    before or after the message, so no rule here reads the call off the message. The
    reply's command says that it stayed closed (`stays-closed`, `post_reply`), since the
    user's resolve reaches the agent only where it retires a question, and the
    agent that was never told can still bring back what it just said.

    A rule that kept every message quiet would leave a question as the agent's only
    way to say it could not do what was asked. A rule keyed on the answer would
    reopen the thread for the result of a task the agent opened, which names no input,
    and leave it closed for the task. A flag on the reply would have to be chosen before the
    agent knows the thread is closed. A message that asks reopens the thread by itself, since the user
    answers a question in its thread and ends one they won't answer by resolving
    it."""
    return thread["closed_by_user"] and not asks


def answer_address(reference: str) -> dict:
    """What an `answer.ref` (`tasks.answer_ref`) addresses: its page, its input
    (`responds`) and the message a reply to that input threads under, or None for a
    `parent` where the input is a press on a page widget, which no reply answers."""
    unknown = (
        f"unknown answer reference {reference!r}; `leaf page state <page>` lists the "
        "one for each answer you owe"
    )
    parsed = ANSWER_REF.fullmatch(reference)
    if parsed is None or not (page_dir := Path(unquote(parsed[3]))).is_dir():
        raise Refused(unknown)
    acting_on(page_dir)
    events = read_events(page_dir)
    event = next((event for event in events if event["id"] == parsed[1]), None)
    if event is None:
        raise DeliveryRefused(unknown)
    parent = (
        read_work(page_dir, events).durable.thread.thread_by_widget.get(event["widget"])
        if event["kind"] in verb_writers()
        else turn_message(event)
    )
    return {
        "page": page_dir,
        "parent": parent,
        "responds": event["id"],
        "ref": reference,
    }


def post_answer(
    reference: str,
    text,
    *,
    drawn: Drawn | None = None,
    check: MessageCheck | None = None,
    **options,
) -> dict | None:
    """Author a complete reply at the answer address a delivery gave.

    The reference chooses page, input and thread destination. All rich reply
    options belong to the durable writer. A direct answer refuses a superseded
    input, except where `post_reply` says.

    Each write's retry key (`post_reply`'s `attempt`) is derived here, never given:
    the whole write, its reference, words and options, in disjoint namespaces for
    answers and failure answers so a failure answer's key never stands in for a later
    answer's. So only a retry identical to an earlier answer returns it, and an
    answer that differs from it goes in as its own write (`post_reply`). Progress
    takes no key, so each line posts.
    """
    address = answer_address(reference)
    page_dir = address["page"]
    if address["parent"] is None:
        # A later pick or settlement may have changed what is owed since the delivery,
        # so the refusal names the answer owed now, or none.
        owed = read_work(page_dir, read_events(page_dir)).answer_by_input.get(
            address["responds"]
        )
        raise Rejected(
            [
                Finding(
                    "not-a-reply",
                    values={
                        "reference": reference,
                        "answer": answer_command(owed, page_dir) if owed else None,
                    },
                )
            ]
        )
    ephemeral = options.get("ephemeral", False)
    if ephemeral:
        attempt = None
    else:
        namespace = "failure" if options.get("failure") is not None else "response"
        write = json.dumps([reference, text, options], sort_keys=True)
        attempt = f"leaf-{namespace}-{sha256(write.encode()).hexdigest()}"
    return post_reply(
        page_dir,
        address,
        text,
        attempt=attempt,
        validate_source=True,
        drawn=drawn,
        check=check,
        **options,
    )


def fail_answer(
    page_dir: Path,
    responds: str,
    failure: str,
    text: str,
    *,
    attempt: str,
    identity: dict,
    claimed_session: str | None = None,
    fence: Callable[[PageTransaction], bool] | None = None,
) -> dict | None:
    """Tell the user no answer to one update is coming, in the update's own terms.

    A harness that gives up on an update settles the task the update's workflow
    `answer` names and hands the next step back to the user, so a failed update is
    never left owed with nobody to answer it:

    - a `reply` answer takes a reply carrying `failure` in its thread, which
      the user resends into;
    - a `status` answer takes a failed pickup: the user's answer to the question
      stands in the log, and answering again sends a new answer.

    An update with no answer outstanding writes nothing, except that a repeated failure
    answer is found by its `attempt` and returned. With `fence`, either writes only
    while `fence` holds of the page under the lock the write takes (`OwedOnly`).
    """
    with PageTransaction(page_dir) as page:
        if claimed_session is not None and page.claim_of(claimed_session) is None:
            raise DeliveryRefused(
                f"page is no longer claimed by session {claimed_session!r}"
            )
        answer = read_work(page_dir, page.events).answer_by_input.get(responds)
    if answer is not None and answer["kind"] == "status":
        return _fail_page_action_answer(
            page_dir, responds, failure, claimed_session, fence
        )
    return post_reply(
        page_dir,
        {"responds": responds},
        text,
        settlement=OwedOnly(fence=fence),
        attempt=attempt,
        failure=failure,
        identity=identity,
        claimed_session=claimed_session,
    )


@contract_writer
def _fail_page_action_answer(
    page_dir: Path,
    responds: str,
    failure: str,
    claimed_session: str | None,
    fence: Callable[[PageTransaction], bool] | None,
) -> dict | None:
    """Record a failed pickup of a page action, rechecking its answer, and `fence`,
    under the lock."""
    with PageTransaction(page_dir) as page:
        if claimed_session is not None and page.claim_of(claimed_session) is None:
            raise DeliveryRefused(
                f"page is no longer claimed by session {claimed_session!r}"
            )
        events = page.events
        answer = read_work(page_dir, events).answer_by_input.get(responds)
        if answer is None or (fence is not None and not fence(page)):
            return None
        [update] = [event for event in events if event["id"] == responds]
        return record_pickup(page, [update], phase="failed", failure=failure)


@contract_writer
def cmd_edit(
    page_dir: Path,
    message: str,
    text,
    *,
    title: str | None = None,
    check: MessageCheck | None = None,
) -> list[dict]:
    """Append a text revision to one agent-authored message, rename the thread it is
    in, or both, and return the records appended.

    The message event is immutable: the edit points back to it, so the log retains
    every wording while readings take the latest, its HTML included
    (`events.thread_structure`). HTML in the new words meets the gates a new
    message's does, `check` included, under the revision the user is looking at,
    which the edit names as such a message does. Where the message holds a widget
    the user has acted on, the edit goes in and Leaf says what becomes of their
    answer (`_answered_widgets`). A summary folding the message stands, and
    Leaf names it (`_folding_summaries`), since only the agent knows whether its
    edit changes what the summary reports. Admission refuses a message another voice
    wrote (`event_contracts._edit_error`). A rename adds no turn and changes no
    question or task. The edit and the rename land together or not at all
    (`event_contracts.append_all_admitted`), so a refused title leaves the text
    unedited.
    """
    title = collapse(title) if title is not None else None
    body = (
        checked_text(page_dir, text, html=True)
        if text is not None or title is None
        else None
    )
    markup = drawn_markup(body) if body is not None else ""
    if markup and check is not None:
        check(page_dir, "edit", markup)
    answered = []
    with PageTransaction(page_dir) as page:
        require_registry(page_dir)
        events = page.events
        named = None
        if title is not None:
            thread = thread_named(page_dir, events, message)
            named = title_event(thread, title)
        edit = None
        if body is not None:
            edit = {
                "kind": "edit",
                "author": "agent",
                "message": message,
                "text": body,
            }
            target = _messages(events).get(message)
            # A message Leaf refuses to edit, such as one the user wrote, is
            # admission's to refuse, in its own words.
            if target is not None and target["author"] == "agent":
                fragment = None
                if markup:
                    revision = latest_revision(page_dir)
                    fragment = check_markup(
                        page_dir,
                        "edit",
                        markup,
                        events,
                        reading=message_reading(page_dir, revision),
                        thread=thread_names(events).get(message),
                        replacing=message,
                    )
                    if revision is not None:
                        edit["revision"] = revision
                answered = [
                    *_answered_widgets(events, message, fragment),
                    *_folding_summaries(page_dir, events, message),
                ]
        records = append_all_admitted(
            page, [event for event in (edit, named) if event is not None]
        )
    note(*answered)
    return records


def _answered_widgets(
    events: list, message: str, rewritten: SourceDocument | None
) -> list[Finding]:
    """What a rewrite of `message` to the markup `rewritten` (None for words alone)
    does to each widget in it the user has acted on. Their latest action stays
    recorded against the ids it rests on (`meaning.depends`: the widget, its unit
    and the options it chose), so it shows wherever the new markup keeps those ids,
    and not once one is gone; a child the user created through the widget lives in
    the log (`meaning.creates`), so no wording needs to hold it. Advice, since the
    agent may mean either."""
    drawn = thread_structure(events).fragments.get(message)
    if drawn is None:
        return []
    withdrawn = withdrawn_ids(events)
    acted = [
        event
        for event in events
        if event["kind"] == "action"
        and event["id"] not in withdrawn
        and event["widget"] in drawn.by_id
    ]
    created = {e["meaning"]["unit"] for e in acted if e["meaning"].get("creates")}
    rests = {e["widget"]: set(e["meaning"]["depends"]) - created for e in acted}
    kept = rewritten.ids if rewritten is not None else set()
    return [
        Finding(
            "edit-answered-widget",
            element_at(drawn.by_id[widget]["tag"], widget),
            {"message": message, "kept": ids <= kept},
        )
        for widget, ids in rests.items()
    ]


def _folding_summaries(page_dir: Path, events: list, message: str) -> list[Finding]:
    """The summary in force that folds `message`, as advice the agent reads after
    editing it: the summary stands as written (`events.active_summaries`)."""
    thread = thread_names(events).get(message)
    if thread is None:
        return []
    threads = active_threads(page_dir, events)
    return [
        Finding(
            "edit-under-summary",
            values={
                "message": message,
                "summary": summary["id"],
                "from": summary["from"],
                "through": summary["through"],
            },
        )
        for summary in active_summaries(events, threads)[thread]
        if message in summary["covers"]
    ]


@contract_writer
def cmd_summarize(
    page_dir: Path,
    from_message: str,
    through_message: str,
    text,
    *,
    label: str | None = None,
    fence=None,
) -> dict | None:
    """Append a presentation summary over one contiguous message range, in the
    thread its first message sits in; or nothing, where `fence`, given the page
    under its lock, says the writer no longer should, as a fork that summarizes a
    thread for the agent (`summary_fork`)."""
    body = checked_text(page_dir, text, allow_empty=True)
    with PageTransaction(page_dir) as page:
        if fence is not None and not fence(page):
            return None
        require_registry(page_dir)
        thread_id = thread_named(page_dir, page.events, from_message)
        record, _ = append_admitted(
            page,
            {
                "kind": "summary",
                "author": "agent",
                "thread": thread_id,
                "from": from_message,
                "through": through_message,
                "text": body,
                **({"label": label} if label is not None else {}),
            },
        )
        return record


@contract_writer
def cmd_resolve(page_dir: Path, name: str) -> dict:
    """Resolve a thread, as the user's own ✓ Resolve does. Same event, naming the
    thread any message in it reaches, and `author` the whole difference, which is how
    the panel can say who resolved it."""
    with PageTransaction(page_dir) as page:
        event = {
            "kind": "resolve",
            "author": "agent",
            "thread": thread_named(page_dir, page.events, name),
        }
        return append_admitted(page, event)[0]


@contract_writer
def cmd_reopen(page_dir: Path, name: str) -> dict:
    """Reopen a thread, as the user's own Reopen does: the same event, addressed as
    `cmd_resolve` addresses its own. It is how the agent brings a thread the user
    resolved back to their list (`_goes_in_unannounced`). Like any reopening, it
    puts back a message of theirs that a resolve had ended unanswered
    (`events.updates_to_answer`)."""
    with PageTransaction(page_dir) as page:
        thread = thread_named(page_dir, page.events, name)
        event = {"kind": "reopen", "author": "agent", "thread": thread}
        return append_admitted(page, event)[0]
