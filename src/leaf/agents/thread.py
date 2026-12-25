"""What the agent says in a page's threads: it opens one, replies, edits, summarizes,
resolves and reopens. `events.md`, "Threads", says what each event means.

`post_reply` is the agent's own command, and `post_answer` the same at the reference a
delivery gave. Both activate the saved source with the reply, so the words and the page
they describe arrive together. An answer goes in only while the input it names is the
newest in force in its thread, so it never settles words the agent hasn't read, and an
identical answer sent again returns the first.

Leaf speaks in the agent's voice in a thread through three writers: `post_line`, a
fork's progress message, `fail_answer`, and `ask_again`. Each reads what the thread is
owed in the transaction it appends in, writes nothing once that has changed, and leaves
the saved source alone."""

import json
from collections.abc import Callable, Sequence
from contextlib import suppress
from functools import partial
from hashlib import sha256
from pathlib import Path
from typing import NamedTuple
from urllib.parse import unquote

from leaf.agents.delivery import DeliveryRefused, record_pickup
from leaf.agents.presence import read_work
from leaf.agents.thread_titles import (
    fallback_title,
    title_event,
)
from leaf.base.files import latest_revision, require_revision
from leaf.base.findings import Finding, Rejected, element_at, note
from leaf.base.harness import message_identity
from leaf.base.leases import contract_writer
from leaf.base.sessions import acting_turn
from leaf.log.event_log import initialized, new_event_id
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
    covered_rewrites,
    dropped_quotes,
    moved_threads,
    source_advice,
)
from leaf.records.event_contracts import append_admitted, append_all_admitted
from leaf.records.tasks import ANSWER_REF, answer_ref, start_event
from leaf.records.transaction import PageTransaction
from leaf.records.work import page_subject
from leaf.records.work_reading import page_work
from leaf.source.anchor_capture import capture_anchor, drawn_part
from leaf.source.data import drawn_readings, read_data
from leaf.source.passages import collapse, drawn_markup
from leaf.source.question_sources import asks
from leaf.source.reading import SourceReading
from leaf.source.registry.kernel import kinds_declaring
from leaf.source.revision_artifact import read_revision
from leaf.source.structure import SourceDocument, shown_in
from leaf.source.vocabulary import require_registry

# The browser check a message's markup runs before it posts
# (`render_check.command.message_check`): given the page, the kind of message and the
# markup, it raises `Rejected` where a widget in the markup doesn't draw. The render
# check stands above this module, so each write takes the check from its command, and
# a write given none posts the markup unrun, as on a host with no browser.
MessageCheck = Callable[[Path, str, str], None]

_REFS = "; `leaf page state <page>` lists the one for each answer you owe"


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
            if asks(rec, registry) and not shown_in(rec, registry)
        ),
        None,
    )


def _checked_body(
    page_dir: Path, kind: str, text: str | None, check: MessageCheck | None
) -> str:
    """The body of an agent's message, its HTML run in a browser by `check`, which a
    write does before it takes the page's lease."""
    body = checked_text(page_dir, text, html=True)
    if check is not None and (markup := drawn_markup(body)):
        check(page_dir, kind, markup)
    return body


def thread_named(page_dir: Path, events: list, name: str) -> str:
    """The id of the thread `name` reaches (`work.page_subject`). Refuses a name that
    reaches none, or a widget on the page, with what the log holds the name as."""
    subject = page_subject(page_dir, events, name)
    if subject is not None and subject["kind"] == "thread":
        return subject["id"]
    held = logged_id(page_dir, read_work(page_dir, events), name)
    known = sorted(_messages(events))
    raise Rejected(
        [
            Finding(
                "unknown-comment", values={"name": name, "held": held, "known": known}
            )
        ]
    )


def _capture(
    page_dir: Path,
    events: list,
    reading: SourceReading,
    revision: int,
    digest: str,
    quote: str,
    element: str,
    part: str,
) -> tuple[dict, list[Finding]]:
    """The anchor a target makes in `reading`, the page's `revision`, whose artifact is
    `digest`, and the notes to give beside it (`anchor_capture`)."""
    from leaf.records.render_reading import drawn_visuals

    page = page_work(events, reading, revision).page
    assert page is not None
    try:
        anchor, found = capture_anchor(
            page.document,
            page.registry,
            quote,
            element,
            part=part,
            **page.logged_words,
            drawn=lambda elements: drawn_readings(
                page_dir, page.document, page.registry, elements
            ),
        )
        if part:
            data = read_data(page_dir, page.registry)["version"]
            drawn = drawn_visuals(page_dir, digest, data).get(element)
            found = drawn_part(element, part, drawn)
    except ValueError as err:
        held = (
            logged_id(page_dir, read_work(page_dir, events), element)
            if element
            else None
        )
        values = {"revision": revision, "error": str(err), "held": held}
        raise Rejected([Finding("unanchorable", values=values)]) from err
    return anchor, [found] if found else []


def _invalid_source(operation: str, error: str) -> Rejected:
    values = {"operation": operation, "error": error}
    return Rejected([Finding("invalid-source", values=values)])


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
    check: MessageCheck | None = None,
) -> dict:
    """The agent's `open_thread`, with its notes said beside the record."""
    from leaf.records.revisioning import check_ahead

    body = _checked_body(page_dir, "comment", text, check)
    check_ahead(page_dir)
    with PageTransaction(page_dir) as page:
        record, found = open_thread(
            page,
            body,
            quote,
            element,
            part,
            title=title,
            question=question,
            parent_task=parent_task,
        )
    note(*found)
    return record


def open_thread(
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
) -> tuple[dict, list[Finding]]:
    """The agent's thread opened in `page`, an open transaction, from a `body` already
    checked (`checked_text`), and the notes to give beside it. It stands on the passage,
    element or part named, read as the user sees the active revision, or on the page as a
    whole. A `question` is asked by a widget in the message that asks, or else in words.
    `identity` names the agent and session where the writer isn't the agent's own
    process."""
    from leaf.records.revisioning import activate_source

    page_dir, events = page.page_dir, page.events
    activation = activate_source(page_dir, transaction=page)
    revision = require_revision(page_dir)
    event = {
        "kind": "comment",
        "author": "agent",
        **(identity or {}),
        "revision": revision,
        "text": body,
    }
    found: list[Finding] = []
    if quote or element or part:
        if activation.error:
            raise _invalid_source("anchor", activation.error)
        stored = read_revision(page_dir, revision)
        reading = stored.under(require_registry(page_dir))
        event["anchor"], found = _capture(
            page_dir, events, reading, revision, stored.digest, quote, element, part
        )
    if markup := drawn_markup(body):
        reading = message_reading(page_dir, revision)
        fragment = check_markup(page_dir, "comment", markup, events, reading=reading)
        question = question and not asking_widget(fragment, reading.registry)
    if question:
        event["question"] = True
    if parent_task is not None:
        event["parent_task"] = parent_task
    if title is not None:
        event["title"] = collapse(title)
    return append_admitted(page, event)[0], found


class OwedAnswer(Exception):
    """A question asked again in a thread that still owes the user a reply: the
    question waits on that reply, after which it is the user's again
    (`questions`). Its words say how to give the reply."""


def ask_again(
    page: PageTransaction, question: str, body: str, identity: dict
) -> dict | None:
    """The agent's message asking `question` (`message:<id>`, or the bare id) again in
    its thread in `page`, an open transaction, from a `body` already checked, which
    reopens the thread if it was resolved. A widget in its HTML that asks, such as a
    choice, asks for it. Otherwise it asks in words: a question first asked in words
    under its own id, and one a widget asked anew. None where `question` names no
    question asked in its thread (`thread_questions`). `OwedAnswer` where the thread
    owes the user a reply, which the question waits on."""
    page_dir, events = page.page_dir, page.events
    message = question.removeprefix("message:")
    name = f"message:{message}"
    try:
        thread = thread_named(page_dir, events, message)
    except Rejected:
        return None
    registry = require_registry(page_dir)
    asked = thread_questions(events, thread, registry)
    if name not in asked:
        return None
    if owed := read_work(page_dir, events).reply_owed(thread):
        raise OwedAnswer(str(_owed_response(page_dir, thread, owed)))
    widget = widget_asks(SourceDocument(drawn_markup(body)), registry)
    return _append_reply(
        page,
        {**identity, "parent": message, "text": body},
        question=[name] if asked[name] and not widget else True,
    )


def _owed_response(
    page_dir: Path, thread: str, owed: dict, code: str = "owed-response"
) -> Finding:
    values = {"thread": thread, "answer": answer_command(owed, page_dir)}
    return Finding(code, values=values)


def widget_asks(fragment: SourceDocument | None, registry: dict) -> bool:
    """Whether a message's HTML as it now reads (`thread_structure`) holds a widget
    that asks (`asking_widget`)."""
    return fragment is not None and bool(asking_widget(fragment, registry))


def thread_questions(events: list, thread: str, registry: dict) -> dict[str, bool]:
    """The questions `thread`'s messages ask, each by the id that names it, and
    whether it was asked in words (`questions.questions_in_words`) rather than by a
    widget (`widget_asks`)."""
    names = thread_names(events)
    asked = dict.fromkeys(questions_in_words(events, names, thread), True)
    for message, fragment in thread_structure(events).fragments.items():
        if names.get(message) == thread and widget_asks(fragment, registry):
            asked[f"message:{message}"] = False
    return asked


def successful_replies(events: list[dict], responds: str) -> list[dict]:
    """Agent answers to the exact input `responds` (`events.is_answer`), in log
    order, folded through `events.build_threads` so edits appear in `text`. Quiet
    `no_reply` settlements stay included from `thread["turns"]`."""
    replies: list[dict] = []
    for thread in build_threads(events, {}).values():
        folded = {message["id"]: message for message in thread["msgs"]}
        replies.extend(
            folded.get(turn["id"], turn)
            for turn in thread["turns"]
            if is_answer(turn) and turn["responds"] == responds
        )
    return replies


class _Destination(NamedTuple):
    """Where a reply goes: its `thread`, the message it hangs from, the input it
    answers, the work a progress message takes in hand, and what the command notes
    beside it."""

    thread: str
    parent: str
    responds: str | None
    in_hand: str | None
    advice: list[Finding]


def _destination(
    page: PageTransaction, address: dict, *, done: bool, ephemeral: bool
) -> _Destination:
    """Read `address` (`post_reply`) against the log. A reply at an input that is no
    longer its thread's newest in force is refused (`superseded-reply`), since it would
    mark input the agent never read answered. At the newest it goes in whether or not
    the input is still owed, and answers it only where nothing has yet.

    `done` in a thread already answered may deliver a task the agent has open there,
    which no reply ends, so each is noted. In a thread that owes an answer the reply
    doesn't give, it is refused, before the user reads a message the agent would have
    to send again."""
    page_dir, events = page.page_dir, page.events
    work = read_work(page_dir, events)
    responds = address.get("responds")
    named = responds or address["parent"]
    thread_id = thread_named(page_dir, events, named)
    owed = work.reply_owed(thread_id)
    answered, settled = responds is None, {named}
    if responds is not None:
        [source] = [event for event in events if event["id"] == responds]
        named = turn_message(source)
        thread = work.durable.threads.get(thread_id)
        places = settle(thread).places if thread else {}
        place = places.get(responds)
        if (
            thread is None
            or place is None
            or place != work.durable.newest_inputs.get(thread_id)
        ):
            held = (
                f"{answer_command(owed, page_dir)} answers the thread"
                if owed is not None
                else "nothing in it is owed now, and"
                f" `leaf thread reply {page_dir} {thread_id}` posts into it"
            )
            found = {"event": responds, "held": held}
            raise Rejected([Finding("superseded-reply", values=found)])
        # A failure answer leaves its input open to a successful one.
        settled = {
            turn["id"]
            for turn in thread["turns"]
            if is_answer(turn)
            and turn["seq"] > place
            and places.get(turn["responds"], -1) >= place
        }
        answered = bool(settled)
    own_tasks = work.durable.log.open_own_tasks
    in_hand = None
    if ephemeral and answered:
        # The newest open task that the input's answer, or the message named, opened.
        opened = [task["id"] for task in own_tasks if task["id"] in settled]
        in_hand = opened[-1] if opened else None
    elif ephemeral and responds in work.answer_by_input:
        in_hand = responds
    advice = [
        Finding(
            "open-own-task",
            values={
                "page": str(page_dir),
                "task": task["id"],
                "title": task["prompt"]["text"],
            },
        )
        for task in own_tasks
        if done and answered and task["thread"] == thread_id
    ]
    if owed is not None and answered and not (ephemeral and responds):
        if done:
            raise Rejected(
                [_owed_response(page_dir, thread_id, owed, "done-while-owed")]
            )
        advice.append(_owed_response(page_dir, thread_id, owed))
    return _Destination(
        thread_id,
        thread_message(events, thread_id, named),
        None if answered or ephemeral else responds,
        in_hand,
        advice,
    )


@contract_writer
def post_reply(
    page_dir: Path,
    address: dict,
    text=None,
    *,
    emoji: str | None = None,
    no_reply: bool = False,
    done: bool = False,
    ephemeral: bool = False,
    question: bool | list[str] = False,
    task: dict | None = None,
    running: str | None = None,
    parent_task: str | None = None,
    resolve: bool = False,
    quote: str = "",
    element: str = "",
    part: str = "",
    detach: bool = False,
    attempt: str | None = None,
    identity: dict | None = None,
    check: MessageCheck | None = None,
) -> dict:
    """Post the agent's reply and return its record, or the record an earlier reply
    with this `attempt` left.

    `address` names an event. `{"responds": id}` answers that input, and with `ref` only
    while the page's owner is the one given that reference. `{"parent": id}` adds to the
    thread the event is in and answers nothing, so an answer the thread owes stays owed.

    The reply says `text`, one `emoji`, or with `no_reply` nothing. What it leaves is
    the agent's word: `done`, a `question` (True, or the ids of questions asked again), or
    a `task`, the fields of the task it opens under its own id (`tasks`), which `running`
    starts with that line. `parent_task` names the own task that one, or the question,
    is a step of (`goals`). `resolve` closes the thread in the same write.

    `ephemeral` posts progress, which answers nothing and leaves the saved source alone.
    On work the agent owes it also takes that work in hand, with its text as the line
    (`tasks.start_reading`)."""
    from leaf.records.revisioning import check_ahead, checked_source

    said: dict = (
        {"no_reply": True}
        if no_reply
        else {"emoji": emoji}
        if emoji is not None
        else {"text": _checked_body(page_dir, "reply", text, check)}
    )
    identity = message_identity() if identity is None else identity
    if not ephemeral:
        check_ahead(page_dir)
    with PageTransaction(page_dir) as page:
        events = page.events
        reference = address.get("ref")
        if reference is not None:
            if all(event["id"] != address["responds"] for event in events):
                raise DeliveryRefused(f"unknown answer reference {reference!r}{_REFS}")
            if reference != answer_ref(
                page_dir, address["responds"], page.delivery_owner
            ):
                raise DeliveryRefused(
                    f"response page claim no longer matches its delivery{_REFS}"
                )
        if repeated := _attempted(events, attempt):
            return repeated
        to = _destination(page, address, done=done or no_reply, ephemeral=ephemeral)
        if no_reply and to.responds is None:
            values = {"thread": to.thread}
            raise Rejected([Finding("no-reply-nothing-owed", values=values)])
        event = {**identity, "parent": to.parent, **said}
        for field, value in (
            ("responds", to.responds),
            ("ephemeral", ephemeral or None),
            ("start", {"item": to.in_hand} if to.in_hand else None),
            ("task", task),
            ("parent_task", parent_task),
            ("attempt", attempt),
        ):
            if value is not None:
                event[field] = value
        checked, placed, found = None, False, []
        if not ephemeral:
            _source, checked = checked_source(page_dir)
            if checked.errors:
                raise _invalid_source("reply", "; ".join(map(str, checked.errors)))
            placed, found = _place(
                page, event, to.thread, checked, quote, element, part, detach
            )
        follow = []
        if running is not None:
            event["id"] = new_event_id(events)
            follow.append(start_event(event["id"], running, identity))
        if resolve:
            follow.append(
                {
                    "kind": "resolve",
                    "author": "agent",
                    **identity,
                    "thread": to.thread,
                }
            )
        record = _append_reply(
            page, event, question=question, checked=checked, follow=follow
        )
    note(*found, *to.advice)
    if record.get("unannounced") and not resolve:
        # The agent may not have heard of the user's resolve, and what it just said may
        # be news they would want to stop for, which only it can judge.
        command = f"leaf thread reopen {page_dir} {record['id']}"
        values = {"thread": to.thread, "command": command}
        note(Finding("stays-closed", values=values))
    if checked is not None:
        # Read apart from the page lease, so the user's page sees the reply at once.
        settled = to.thread if placed or resolve else None
        note(*_revision_advice(page_dir, events, record, checked, settled))
    return record


def _place(
    page: PageTransaction,
    event: dict,
    thread: str,
    checked: SourceCheck,
    quote: str,
    element: str,
    part: str,
    detach: bool,
) -> tuple[bool, list[Finding]]:
    """Give a reply's `event` the place it moves `thread` to in the revision `checked`
    makes; whether it gives one, and the notes to give beside it. Refuses a reply in
    words that gives none where a revision, this one included, moved the thread to its
    element: only the agent knows what its rewrite did with the words."""
    page_dir, events = page.page_dir, page.events
    # Admission refuses a reply into a thread that is taken back.
    before = active_threads(page_dir, events).get(thread)
    moving = bool(quote or element or part)
    if before is None:
        return False, []
    if (moving or detach) and before["root"].get("holds"):
        raise Rejected([Finding("held-anchor", values={"thread": thread})])
    if moving:
        assert checked.artifact is not None
        capture = partial(
            _capture,
            page_dir,
            events,
            checked.reading,
            checked.revision.candidate,
            checked.artifact.digest,
            quote,
        )
        event["anchor"], found = capture(element, part)
        # Words the files don't hold once, as a patch's lines, are looked for where the
        # thread stood, while the page still holds that.
        stood = (before["anchor"] or {}).get("element")
        if stood and found and event["anchor"]["element"] is None:
            with suppress(Rejected):
                event["anchor"], found = capture(stood, part)
        return True, found
    if detach:
        # A thread a revision detached already keeps the anchor it left.
        if before["anchor"] is None:
            return False, []
        event["anchor"] = None
        return True, []
    if "text" in event and (
        owed := [
            Finding("rewritten-anchor", values=moved.values)
            for moved in moved_threads(page_dir, events, 0, checked)
            if moved.values["thread"] == thread and moved.values["element"] is not None
        ]
    ):
        raise Rejected(owed)
    return False, []


def _attempted(events: list, attempt: str | None) -> dict | None:
    """The record an earlier write with this `attempt` left. Each caller's key covers
    its whole write."""
    if attempt is None:
        return None
    return next((event for event in events if event.get("attempt") == attempt), None)


def _append_reply(
    page: PageTransaction,
    event: dict,
    *,
    question: bool | list[str] = False,
    checked: SourceCheck | None = None,
    follow: Sequence[dict] = (),
) -> dict:
    """Append a reply in the agent's voice from its writer's fields, with `follow` in
    the same write and, given `checked`, the saved source put live by it.

    A widget in the message that asks owns a bare `question`, while questions named by
    id stand beside it. A thread nobody has titled takes a title from its opening
    words, except from progress and a failure answer.

    A thread the user resolved stays closed, and the message goes in `unannounced`,
    unless it asks them something. They end most threads with a last word and then
    Resolve, which means they are done with the thread, not that they took the word
    back. The user chose this, and that bringing the thread back is the agent's call
    (`cmd_reopen`)."""
    page_dir, events = page.page_dir, page.events
    thread_id = thread_names(events)[event["parent"]]
    thread = active_threads(page_dir, events).get(thread_id)
    event = {"kind": "reply", "author": "agent", **event}
    asking = None
    if markup := drawn_markup(event.get("text", "")):
        event["revision"] = latest_revision(page_dir)
        reading = (
            message_reading(page_dir, event["revision"])
            if checked is None
            else checked.reading
        )
        fragment = check_markup(
            page_dir, "reply", markup, events, reading=reading, thread=thread_id
        )
        if event.get("ephemeral") and fragment.lf_elements:
            raise Rejected([Finding("ephemeral-content")])
        asking = asking_widget(fragment, reading.registry)
    if asking and any(after["kind"] == "resolve" for after in follow):
        raise Rejected([Finding("resolve-with-open-work")])
    if question and not (asking and question is True):
        event["question"] = question
    if turn := acting_turn(event.get("session")):
        event["turn"] = turn
    if thread is not None and not ("ephemeral" in event or "failure" in event):
        if thread["closed_by_user"] and not (
            asking or "question" in event or "no_reply" in event
        ):
            event["unannounced"] = True
        if thread["title"] is None and (title := fallback_title(thread)):
            event["title"] = title
    if checked is None:
        return append_all_admitted(page, [event, *follow])[0]
    from leaf.records.revision_activation import activate_checked_event

    return activate_checked_event(page, checked, event, follow=follow)


def _revision_advice(
    page_dir: Path,
    events: list,
    record: dict,
    checked: SourceCheck,
    settled: str | None,
) -> list[Finding]:
    """What `page check` would advise on the revisions activated since the agent's last
    reply, read from the log before this one (`events`), so a revision that answers a
    message needs no check before its reply. It leaves out the thread the reply places
    or closes itself (`settled`).

    A reply that answers an input also lists the lines the page has gained since the
    later of that input and the agent's last reply (`new-words`)."""
    revision = checked.revision.candidate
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
    fresh = revision > last
    advice = [
        finding
        for finding in (
            *(moved_threads(page_dir, events, last, checked) if fresh else ()),
            *dropped_quotes(page_dir, events, checked),
        )
        if finding.values["thread"] != settled
    ]
    if not fresh:
        return advice
    # The reply holds the `restated` marks of the revision it put live.
    log = [*events, record]
    advice += covered_rewrites(page_dir, log, last, checked)
    advice += source_advice(page_dir, checked)
    asked = next(
        (
            event.get("revision", 0)
            for event in events
            if event["id"] == record.get("responds")
        ),
        0,
    )
    since = max(last, asked)
    if (
        asked
        and since < revision
        and (gained := _gained_lines(page_dir, log, since, revision))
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


def post_answer(reference: str, text=None, **options) -> dict:
    """Answer the input an `answer.ref` (`tasks.answer_ref`) names, with `post_reply`'s
    options. The retry key is the whole write, so only an identical answer returns the
    earlier one. Progress takes none, so each line posts."""
    parsed = ANSWER_REF.fullmatch(reference)
    if parsed is None or not initialized(page_dir := Path(unquote(parsed[3]))):
        raise DeliveryRefused(f"unknown answer reference {reference!r}{_REFS}")
    acting_on(page_dir)
    check = options.pop("check", None)
    attempt = None
    if not options.get("ephemeral"):
        write = json.dumps([reference, text, options], sort_keys=True)
        attempt = f"leaf-response-{sha256(write.encode()).hexdigest()}"
    address = {"responds": parsed[1], "ref": reference}
    return post_reply(page_dir, address, text, attempt=attempt, check=check, **options)


@contract_writer
def post_line(
    page_dir: Path,
    thread: str,
    text: str,
    *,
    session: str,
    fence: Callable[[PageTransaction], bool],
) -> dict | None:
    """Post `text` as `session`'s progress message in `thread`, or nothing where the
    thread owes no answer or `fence` no longer holds of the page. It takes nothing in
    hand: its writer is not the turn that will answer, and a start would read as that
    turn's."""
    body = checked_text(page_dir, text, html=True)
    with PageTransaction(page_dir) as page:
        claim = page.claim_of(session)
        if claim is None:
            raise DeliveryRefused(f"page is no longer claimed by session {session!r}")
        owed = read_work(page_dir, page.events).reply_owed(thread)
        if owed is None or not fence(page):
            return None
        line = {
            "agent": claim["agent"],
            "session": claim["id"],
            "parent": owed["parent"],
            "text": body,
            "ephemeral": True,
        }
        return _append_reply(page, line)


@contract_writer
def fail_answer(
    page_dir: Path,
    responds: str,
    failure: str,
    text: str,
    *,
    attempt: str,
    identity: dict | None = None,
    fence: Callable[[PageTransaction], bool] | None = None,
) -> dict | None:
    """Tell the user no answer to one update is coming, which hands the next step back
    to them: in its thread by a reply carrying `failure`, or for a press on a page
    widget by a failed pickup. An update that is owed nothing takes nothing, except that
    a repeated failure answer is found by its `attempt` and returned. With `fence`,
    writes only while it holds of the page."""
    with PageTransaction(page_dir) as page:
        if repeated := _attempted(page.events, attempt):
            return repeated
        answer = read_work(page_dir, page.events).answer_by_input.get(responds)
        if answer is None or (fence is not None and not fence(page)):
            return None
        if answer["kind"] == "status":
            [update] = [event for event in page.events if event["id"] == responds]
            return record_pickup(page, [update], phase="failed", failure=failure)
        return _append_reply(
            page,
            {
                **(identity or {}),
                "parent": answer["parent"],
                "text": text,
                "responds": responds,
                "attempt": attempt,
                "failure": failure,
            },
        )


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
        _checked_body(page_dir, "edit", text, check)
        if text is not None or title is None
        else None
    )
    markup = drawn_markup(body) if body is not None else ""
    answered = []
    with PageTransaction(page_dir) as page:
        require_registry(page_dir)
        events = page.events
        named = None
        if title is not None:
            named = title_event(thread_named(page_dir, events, message), title)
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
    and not once one is gone. Advice, since the agent may mean either."""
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
    rests = {e["widget"]: set(e["meaning"]["depends"]) for e in acted}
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
        for summaries in active_summaries(events, threads).values()
        for summary in summaries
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
    resolved back to their list (`_append_reply`). Like any reopening, it
    puts back a message of theirs that a resolve had ended unanswered
    (`events.updates_to_answer`)."""
    with PageTransaction(page_dir) as page:
        thread = thread_named(page_dir, page.events, name)
        event = {"kind": "reopen", "author": "agent", "thread": thread}
        return append_admitted(page, event)[0]
