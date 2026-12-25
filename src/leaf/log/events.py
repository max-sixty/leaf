"""Pure folds over the append-only event model."""

import re
from bisect import insort
from collections import OrderedDict
from collections.abc import Iterator
from functools import lru_cache
from heapq import heappop, heappush
from math import inf
from operator import itemgetter
from typing import NamedTuple

from leaf.base.findings import Finding
from leaf.source.passages import drawn_markup, fitted, message_words
from leaf.source.registry.kernel import kinds_declaring
from leaf.source.structure import SourceDocument


def withdrawn_ids(events: list) -> set:
    """Event ids some later undo withdrew (`undoes`).

    An undo names the event it withdraws and carries no counter-state, so every
    projection drops those ids. The thread an action answered is open again once
    the answer is withdrawn, and the undo walk steps back past what it has
    already taken."""
    return {e["undoes"] for e in events if e.get("undoes")}


def event_coordinate(event: dict) -> tuple[str, str, str]:
    """The owner-unit-verb coordinate an admitted action or report stands on.

    Admission stores the one part a registry-free reader cannot recover,
    `meaning.unit`; the owner and verb are the event's own `widget` and `verb`."""
    return (event["widget"], event["meaning"]["unit"], event["verb"])


def document_identity(scope: str, revision: int | None = None) -> dict:
    """The document a widget event is made in, from its scope and revision.

    A `page` event's document is the revision it names; a `thread` event's is the
    message markup, which no revision carries: an edit rewrites it in place
    (`thread_structure`). Admission, thread folds, and the browser all key documents on this
    identity."""
    if scope == "thread":
        return {"kind": "thread"}
    return {"kind": "page", "revision": revision}


def event_document(event: dict) -> dict:
    """The document an admitted widget event was made in (`meaning.scope`)."""
    return document_identity(event["meaning"]["scope"], event["revision"])


def is_answer(event: dict) -> bool:
    """Whether an event is an agent's answer to the input its ``responds`` names.

    A thread parent locates presentation; only ``responds`` names the input an
    answer settles. User replies and progress carry none. A failure answer names the
    input it gives up on without answering it, so an answer may still follow it.
    """
    return (
        event["kind"] == "reply"
        and event["author"] == "agent"
        and event.get("responds") is not None
        and "failure" not in event
    )


def spoken_messages(thread: dict) -> list:
    """Messages that say something, in words or with an emoji, including retained
    progress messages.

    A message the user took back keeps its place with nothing said
    (`build_threads`). Presentation ranges include ephemeral messages; semantic
    turn-taking reads :func:`conversation_turns` instead.
    """
    return [m for m in thread["msgs"] if "withdrawn" not in m]


def conversation_turns(thread: dict) -> list:
    """Spoken messages that participate in the exchange, excluding progress messages."""
    return [
        message for message in spoken_messages(thread) if not message.get("ephemeral")
    ]


def exchange(thread: dict) -> list:
    """The conversation's turns and the user's edits of its messages, in log order.

    A user's `edit` hands the thread to the agent as a reply would, under the edit's
    id, while every surface shows it as the message's new wording rather than a
    message beside it (`build_threads`, ``edits``). So only who owes the next word
    reads it (`unanswered_updates`, `workflows`); what a thread says, and what a question
    asked since a message waits on, read the messages (`conversation_turns`). An
    agent's edit corrects its own words and hands nothing over, so it is no turn."""
    return sorted(
        [*conversation_turns(thread), *thread["edits"]],
        key=lambda m: m["seq"],
    )


def turn_message(turn: dict) -> str:
    """The message a turn is shown as: an edit's message, else the turn's own."""
    return turn["message"] if turn["kind"] == "edit" else turn["id"]


class UndoReading:
    """Indexed eligibility for the user's one-step withdrawals.

    The browser exposes every undoable event in force in one reading, so checking each
    candidate by scanning the event log again turns a linear state read into a
    quadratic one. This index computes the shared facts once, event identity and
    withdrawals, and the append door uses the same reading for its authoritative
    check, while callers that only have one candidate can keep using
    :func:`undo_error`.
    """

    def __init__(self, events: list, *, withdrawn: set | None = None):
        self.events_by_id = {event["id"]: event for event in events}
        self.withdrawn = withdrawn_ids(events) if withdrawn is None else withdrawn

    def error(self, event: dict) -> Finding | None:
        """The finding the append door refuses one proposed ``undo`` event on."""
        named = {"undoes": event["undoes"]}
        target = self.events_by_id.get(event["undoes"])
        if target is None:
            return Finding("unknown-undo", values=named)
        named["target"] = target["kind"]
        if target["author"] != "user":
            return Finding("foreign-event", values=named)
        if target["id"] in self.withdrawn:
            return Finding("withdrawn-event", values=named)
        if target["kind"] not in kinds_declaring("undoable"):
            return Finding(
                "unundoable",
                values={**named, "undoable": sorted(kinds_declaring("undoable"))},
            )
        return None


def undo_error(event: dict, events: list) -> Finding | None:
    """Why this undo may not take back the event it names, or None.

    Checked once here, at the door the browser writes through, so nothing
    downstream asks a second time whether an `undoes` points at something real.
    Two tabs racing to take back the same event are the one case this refuses
    that nothing is wrong with: the second is a no-op, and refusing it costs a
    notice where accepting it would leave two withdrawals of one event in a log
    whose every other line is something the user did.

    Every undoable event of the user's own, a message or a reaction included, is theirs to
    take back however far the agent has got with it, answered or resolved: what
    answered a message keeps its place (`build_threads`), and the agent is told of the
    withdrawal as it was of the event (`event_contracts.admitted_event`). The browser
    offers exactly the events this reading admits
    (`served_state.document.browser_undo_candidates`)."""
    return UndoReading(events).error(event)


def is_reaction_chip(turn: dict, thread: dict) -> bool:
    """Whether `turn` is a user's inline reaction chip rather than a spoken turn,
    an agent emoji reply, or a root reaction comment (`events.md`, "Reactions")."""
    return (
        turn.get("author") != "agent"
        and "emoji" in turn
        and turn["id"] != thread["root"]["id"]
    )


def standing_withdrawn(events: list, withdrawn: set) -> set:
    """The withdrawn messages something still in force stands on: a message naming
    one as its parent, or a task attached to the thread one opened. Each keeps its
    place in its thread with nothing in it (`build_threads`), so what answered it
    keeps its context and its thread its name. Quiet `--no-reply` settlements leave
    no visible message, so nothing stands on their parent. A parent is always older
    than its message, so one pass from the newest event finds a chain of them."""
    standing = set()
    for event in reversed(events):
        if event["kind"] == "task" and event["subject"]["kind"] == "thread":
            standing.add(event["subject"]["id"])
        elif (
            event["kind"] in kinds_declaring("message")
            and not event.get("no_reply")
            and "parent" in event
            and (event["id"] not in withdrawn or event["id"] in standing)
        ):
            standing.add(event["parent"])
    return standing & withdrawn


def unshown(events: list, withdrawn: set) -> set:
    """The withdrawn events that no reading shows: every withdrawn id but the
    messages something still stands on (`standing_withdrawn`). A message or thread
    named by one of these is gone, and nothing new may name it."""
    return withdrawn - standing_withdrawn(events, withdrawn)


class ThreadStructure(NamedTuple):
    ids: set
    by_id: dict
    fragments: dict
    # Current widget id → the message declaring it.
    message_by_widget: dict
    withdrawn: set
    # Every id any wording of an agent's message held → that message.
    holders: dict
    # Each agent message → the logged event it now reads as: the message, or its latest
    # edit still in force.
    worded_by: dict


def logged_fragment(event: dict) -> SourceDocument | None:
    """The parse of the markup a logged agent message, or an agent's edit of one, draws
    where its Markdown holds HTML (`passages.drawn_markup`),
    shared read-only; None for any other event.

    The log is append-only, so each wording is one immutable fragment for the page's
    lifetime, and every reader of the log takes this one parse of it. The parse is a
    function of the text alone, so it is held by that text, which names it exactly
    whichever page and log it came from. Text a writer hands in has not been admitted
    yet and is another fact: its gate parses it afresh
    (`authored_checks.admission.check_markup`)."""
    if (
        event["kind"] in ("comment", "reply", "edit")
        and event.get("author") == "agent"
        and "text" in event
    ):
        return _fragment(event["text"])
    return None


@lru_cache(maxsize=16384)
def _fragment(text: str) -> SourceDocument | None:
    return SourceDocument(markup) if (markup := drawn_markup(text)) else None


def thread_structure(events: list) -> ThreadStructure:
    """Each agent message's markup as it now reads, as the panel's id universe: its
    latest edit still in force, else the words it was sent with, the words
    `build_threads` shows. `fragments` is ordered by when each message's current
    wording was written.

    `holders` keeps every id any of a message's wordings held, a withdrawn edit's
    included, so no other message or revision takes it (`check_markup`,
    `authored_checks.source`): an action the user made on that id would otherwise land
    on another element. The message itself may take it back in a later edit, which is
    how an answered widget keeps its answer."""
    withdrawn = withdrawn_ids(events)
    worded_by, holders, latest = {}, {}, {}
    for e in events:
        if e["kind"] == "edit":
            message = e["message"]
            if message not in worded_by:
                continue
        elif (
            e["kind"] in ("comment", "reply")
            and e.get("author") == "agent"
            and "text" in e
        ):
            message = e["id"]
        else:
            continue
        fragment = logged_fragment(e)
        if fragment:
            for identity in fragment.ids:
                holders.setdefault(identity, message)
        if e["kind"] != "edit" or e["id"] not in withdrawn:
            worded_by[message] = e
            latest.pop(message, None)
            latest[message] = fragment
    ids, by_id, fragments, message_by_widget = set(), {}, {}, {}
    for message, fragment in latest.items():
        if fragment:
            fragments[message] = fragment
            ids.update(fragment.ids)
            by_id.update(fragment.by_id)
            message_by_widget.update(dict.fromkeys(fragment.by_id, message))
    return ThreadStructure(
        ids, by_id, fragments, message_by_widget, withdrawn, holders, worded_by
    )


# The most characters of a thread's name, more than any list shows on one line.
NAME_CHARS = 120


def thread_name(thread: dict) -> str | None:
    """What every surface calls `thread`: its opening words, less a command they lead
    with, and then what they are about, the passage or element they stand on. So a short
    opening, a drawing or a reaction is told apart by what it is on, and a long one fills
    the name alone. No reply changes the name, which would redraw it over a thread the
    user is reading and say news Leaf holds back for them. None where nothing says
    anything. The browser names a thread its server hasn't read yet by its opening words
    alone (`records/thread/messages.js`, `threadName`)."""
    spoken = (
        message_words(message.get("text", ""), message["author"] == "agent")
        or message.get("emoji")
        or ("Drawing" if "drawing" in message else "")
        for message in conversation_turns(thread)
    )
    opening = re.sub(r"^/[\w:-]+ ", "", next(filter(None, spoken), ""))
    element = thread["root"].get("facts", {}).get("element", {})
    quote = (thread["root"].get("anchor") or {}).get("quote")
    about = f"“{quote}”" if quote else element.get("name") or element.get("says")
    return fitted(" · ".join(filter(None, (opening, about))), NAME_CHARS) or None


def build_threads(
    events: list, within: dict, *, structure: ThreadStructure | None = None
) -> dict:
    """Fold threads using the admitted answer coordinate.

    Answer effects survive retirement of their source widget. An unrelated action
    of another verb cannot supersede one, while an explicit answer with null
    effect replaces a closing answer without itself closing a thread. ``anchor`` is
    the thread's current page location, which the latest revision to move it or
    reply carrying one sets; the ``root`` keeps the anchor the thread opened on, which is
    what the thread is about wherever a move has put it. ``places`` holds every anchor it
    has had, each with the revision that set it, for `anchor_at`.
    A new reply resumes the thread; failure answers and progress leave its
    closure in force, and so does a message the agent sent `unannounced`
    into a thread the user resolved (`thread.post_reply`). A later resolution closes
    it again.
    ``edits`` holds the user's edits in log order, each with ``was``, the words
    it replaced: each shows as its message's wording and stands in the exchange as a
    turn of its own (`exchange`), so it resumes the thread as a reply does.
    ``turns`` is the thread's history of the user's inputs and the agent's answers, in
    log order, which `settle` walks: every turn said in the thread, the ones since
    taken back included, each action on a widget a message in it sent, from each place
    the action comes into force (shown with that place as its ``seq``), and each undo
    that took one of them back. Only the server reads it.

    Whether a thread stands closed is read at every place in the log
    (`_ClosureHistory`): the latest closing or reopening still in force decides it.
    A closing is a resolution, or an action winning its coordinate whose answer
    names the thread; a reopening is a reopen, a spoken reply, or the user's
    rewrite of a message. Taking one back or an action superseded leaves the one
    before deciding, at the place where that happened, and a revision restating what
    an action rests on leaves what the revision reads of it (`InForce`), which answers
    nothing.
    ``closings`` holds each closing still in force that no reopen took back
    (`_ClosureHistory.closings`), in log order, however a reply reopened the thread
    since, which ends every question asked before it (`questions`).
    ``answered_by`` is the closing that answers for a closed thread
    (`_ClosureHistory.answering`), or null (`updates_to_answer`), and ``closed_by_user`` says
    whether the user's own resolve is among the closings in force since the thread
    last stood open, whatever closed it after (`thread.post_reply`). Only the server
    reads these three. ``resolved`` is the closing that stands at the end of the log,
    or null.

    Each thread is keyed by, and carries as ``id``, the id of the comment that
    opened it, its ``root``: the name every question, task, workflow, and summary
    uses for it. Admission names as a parent only a message some reading shows
    (`event_contracts._parent_error`), so each reply it admits lands in a thread.

    A message the user took back leaves every reading, except where something still
    in force stands on it (`standing_withdrawn`): there it keeps its place with no
    words and no mark, and ``withdrawn`` names the undo and what it said, as a
    deleted message's ``edited`` does. It is no turn (`spoken_messages`), so nothing is
    owed it, and it names, reopens and moves nothing, and its rewrites change nothing.
    """
    structure = structure or thread_structure(events)
    withdrawn = structure.withdrawn
    message_kinds = kinds_declaring("message")
    standing = standing_withdrawn(events, withdrawn)
    undos = {e["undoes"]: e for e in events if e.get("undoes") in standing}
    # Every action at a coordinate competes, including a non-answer, so thread
    # settlement and visible state read the same winning action: walked in log
    # order, which ends where the final reading does (`InForce`).
    in_force = InForce(within)
    closures = _ClosureHistory()
    threads: dict[str, dict] = {}
    thread_for: dict[str, dict] = {}
    messages = {}
    said_in: dict[str, dict] = {}
    # Each message the user rewrote, with the rewrites, which reopen nothing once
    # the message is withdrawn; and what has been withdrawn so far.
    rewrites: dict[str, list[str]] = {}
    withdrawn_so_far: set[str] = set()

    for e in events:
        # Every turn said in a thread stays in its history, and so does the user
        # taking one back, so what an answer settled stays settled
        # (`settle`).
        home = (
            said_in.get(e["undoes"])
            if e["kind"] == "undo"
            else thread_for.get(e.get("parent", e.get("message")))
        )
        if home is not None and in_history(e, message_kinds):
            home["turns"].append(e)
            said_in[e["id"]] = home
        # Whether each thread stands closed: what the event puts in force and what it
        # takes out of it.
        kind = e["kind"]
        put, out = [], []
        if kind == "undo":
            withdrawn_so_far.add(e["undoes"])
            out = [e["undoes"], *rewrites.get(e["undoes"], ())]
        for change in in_force.step(e):
            if change.before is not None:
                out.append(change.before["id"])
            action = change.after
            if action is None:
                continue
            if answered := threads.get(action["meaning"].get("answer")):
                put.append((answered, action, True))
            # An undo can bring back a previous action on a message's widget.
            if thread := thread_for.get(
                structure.message_by_widget.get(action["widget"])
            ):
                thread["turns"].append(
                    action if action is e else {**action, "seq": e["seq"]}
                )
                said_in[action["id"]] = thread
        # A resolve naming a comment that opened a thread nothing else stands on
        # closes nothing once the user takes the comment back: the thread is gone.
        if kind in ("resolve", "reopen") and (thread := thread_for.get(e["thread"])):
            put.append((thread, e, kind == "resolve"))
        elif (
            kind == "reply" and _resumes(e) and (thread := thread_for.get(e["parent"]))
        ):
            put.append((thread, e, False))
        elif (
            kind == "edit"
            and e["author"] != "agent"
            and e["message"] not in withdrawn_so_far
            and (thread := thread_for.get(e["message"]))
        ):
            put.append((thread, e, False))
            rewrites.setdefault(e["message"], []).append(e["id"])
        closures.step(put, out)
        # Where the revision this event puts live leaves each thread whose words it
        # dropped. A thread whose opening comment was since taken back stands nowhere.
        for moved, anchor in e.get("moved", {}).items():
            if thread := threads.get(moved):
                _placed(thread, e, anchor)
        # An event the user withdrew settles nothing, whichever way it settled:
        # the log holds it and no reading of the log stands on it.
        if e["id"] in withdrawn and e["id"] not in standing:
            # A reply since taken back from its thread stays a name of that thread.
            if e["kind"] == "reply" and e["parent"] in thread_for:
                thread_for[e["id"]] = thread_for[e["parent"]]
            continue
        if e["kind"] == "comment":
            message = message_reading(e, undos.get(e["id"]))
            messages[e["id"]] = message
            thread = {
                "id": e["id"],
                "root": message,
                "title": None,
                "anchor": message.get("anchor"),
                "places": [(0, message.get("anchor"))],
                "msgs": [message],
                "edits": [],
                "turns": [],
                "closings": [],
                "resolved": None,
                "answered_by": None,
                "closed_by_user": False,
            }
            threads[e["id"]] = thread
            thread_for[e["id"]] = thread
            if in_history(e, message_kinds):
                thread["turns"].append(e)
                said_in[e["id"]] = thread
            continue
        if e["kind"] == "edit":
            message = messages.get(e["message"])
            # A rewrite of a message since taken back changes words no reading shows.
            if message is not None and "withdrawn" not in message:
                # The user rewriting their words speaks again, as a reply would: the
                # agent owes the new wording an answer, and a closed thread opens. The
                # edit keeps the words it replaced, which answers already given
                # were about.
                if e["author"] != "agent":
                    thread = thread_for[e["message"]]
                    thread["edits"].append({**e, "was": message["text"]})
                message.update(rewritten(message, e))
            continue
        if e["kind"] == "reply":
            thread = thread_for.get(e["parent"])
            if thread is None:
                continue
            thread_for[e["id"]] = thread
            # Quiet `--no-reply` settlements settle waiting turns in `thread["turns"]`
            # without adding a visible message to the thread transcript.
            if e.get("no_reply"):
                continue
            message = message_reading(e, undos.get(e["id"]))
            messages[e["id"]] = message
            thread["msgs"].append(message)
            # A reply taken back keeps only its place: it reopens and moves nothing.
            if "withdrawn" in message:
                continue
            if "anchor" in e:
                _placed(thread, e, e["anchor"])
    for thread in threads.values():
        thread["title"] = thread_name(thread)
        thread["resolved"] = closures.standing(thread)
        thread["answered_by"] = closures.answering(thread)
        thread["closed_by_user"] = any(
            _users_resolve(closing) for closing in closures.since_open(thread)
        )
        thread["closings"] = closures.closings(thread)
    return threads


def _placed(thread: dict, event: dict, anchor: dict | None) -> None:
    thread["anchor"] = anchor
    thread["places"].append((event.get("revision", 0), anchor))


def anchor_at(thread: dict, revision: int) -> dict | None:
    """Where a thread (`build_threads`) stands on `revision`: the last place no later
    revision set."""
    return next(at for since, at in reversed(thread["places"]) if since <= revision)


def _resumes(reply: dict) -> bool:
    """Whether a reply resumes its thread: failure answers, progress, quiet
    `no_reply` settlements, and the user's reactions leave its closure in force,
    and so does a message the agent sent into a thread the user resolved without
    asking them anything (`unannounced`, `thread.post_reply`)."""
    return not (
        "failure" in reply
        or reply.get("ephemeral")
        or reply.get("unannounced")
        or reply.get("no_reply")
        or ("emoji" in reply and reply["author"] != "agent")
    )


def _users_resolve(closing: dict) -> bool:
    """Whether a closing is the user's own resolve, which takes the thread off their
    list and answers nothing in it (`updates_to_answer`)."""
    return closing["kind"] == "resolve" and closing["author"] == "user"


class _ClosureHistory:
    """Each thread's closings and reopenings in force, in log order. The latest in force
    decides; one taken out leaves the one before it deciding, wherever it was put in. A
    step costs what its threads hold in force: their spoken messages, rewrites and
    closings."""

    def __init__(self):
        # thread id → (place, event id, closes, event), in log order.
        self._held: dict[str, list[tuple[float, str, bool, dict]]] = {}
        self._thread: dict[str, dict] = {}

    def standing(self, thread: dict) -> dict | None:
        """The closing that decides the thread now, or None while it is open."""
        held = self._held.get(thread["id"])
        return held[-1][3] if held and held[-1][2] else None

    def answering(self, thread: dict) -> dict | None:
        """The newest closing that answers for the thread, of those in force since
        it last stood open, or None: any closing but the user's own resolve, which
        takes the thread off their list and settles nothing the agent owes
        (`updates_to_answer`). The user resolving a thread the agent already closed leaves
        the agent's closing answering for it."""
        return next(
            (
                closing
                for closing in self.since_open(thread)
                if not _users_resolve(closing)
            ),
            None,
        )

    def since_open(self, thread: dict) -> Iterator[dict]:
        """The closings in force since the thread last stood open, newest first."""
        for _place, _identity, closes, event in reversed(
            self._held.get(thread["id"], ())
        ):
            if not closes:
                return
            yield event

    def closings(self, thread: dict) -> list[dict]:
        """The thread's closings in force that no reopen took back, in log order.
        A reopen takes back the closings since the thread last stood open, except
        that the agent's leaves the user's own."""
        closings = []
        reopening = None
        for _place, _identity, closes, event in reversed(
            self._held.get(thread["id"], ())
        ):
            if not closes:
                reopening = event if event["kind"] == "reopen" else None
            elif reopening is None or (
                reopening["author"] == "agent" and event["author"] != "agent"
            ):
                closings.append(event)
        return closings[::-1]

    def step(self, put: list, out: list) -> None:
        """Take out of force each event `out` names and put each `(thread, event,
        closes)` in `put` into it."""
        for identity in out:
            if (thread := self._thread.pop(identity, None)) is not None:
                held = self._held[thread["id"]]
                held[:] = [entry for entry in held if entry[1] != identity]
        for thread, event, closes in put:
            insort(
                self._held.setdefault(thread["id"], []),
                (event.get("seq", inf), event["id"], closes, event),
                key=itemgetter(0),
            )
            self._thread[event["id"]] = thread


def in_history(event: dict, messages: frozenset[str]) -> bool:
    """Whether a thread's history keeps an event as a turn: a message, of
    `messages`' kinds, that is no progress, or the user's rewrite of one
    (`exchange`), or an undo, which `build_threads` keeps only where it takes a turn
    back: what settles a batch of turns."""
    kind = event["kind"]
    if kind in messages:
        return not event.get("ephemeral")
    return kind == "undo" or (kind == "edit" and event["author"] != "agent")


# What a message says: its words, its reaction's emoji and its drawing, and whether its
# words suggest a rewrite of the page.
SAID = ("text", "emoji", "drawing", "suggestion")


def rewritten(message: dict, edit: dict) -> dict:
    """What a rewrite changes of a message as a thread holds it (`message_reading`):
    its words, and `edited`, when it was last rewritten and what it said before, so a
    reader of the thread alone sees which answers were about other words. A rewrite to
    no words deletes the message (`deleted` in state/thread/model.js)."""
    return {
        "text": edit["text"],
        "edited": {
            **{key: edit[key] for key in ("id", "seq", "ts")},
            "was": message["text"],
        },
    }


def message_reading(event: dict, undo: dict | None) -> dict:
    """A message as a thread holds it: the record, or, where `undo` took it back and
    something still stands on it, its place with no words and no mark, `was` keeping
    the words it was sent with, or its reaction's emoji."""
    if undo is None:
        return dict(event)
    kept = {key: value for key, value in event.items() if key not in SAID}
    was = event.get("emoji", event.get("text", ""))
    return kept | {
        "text": "",
        "withdrawn": {"id": undo["id"], "ts": undo["ts"], "was": was},
    }


def active_summaries(events: list, threads: dict) -> dict[str, list[dict]]:
    """Current presentation summaries for every thread, by thread id.

    A summary replaces every earlier summary it overlaps, in full. Edits
    leave the summary standing. The maintainer chose to tell the agent of an
    edit under a summary (`thread.cmd_edit` and the registry's `edit` clauses)
    because only the agent can judge whether the summary still holds
    (`skills/leaf/SOUL.md`, "Let the agent decide"). Progress keeps its own
    place (`progress_completions`).
    """
    written = {}
    for event in events:
        if event["kind"] == "summary" and event["thread"] in threads:
            written.setdefault(event["thread"], []).append(event)
    return {
        thread_id: _thread_summaries(thread, written.get(thread_id, []))
        for thread_id, thread in threads.items()
    }


def progress_completions(thread: dict) -> dict[str, dict]:
    """The agent message that supersedes each progress message of `thread`: the next
    one the agent says in it, a step, an answer or a failure. A step the user wrote
    after waits for the agent's next message that is more than a step, so a step said
    below the user's message leaves the one above it standing. So the thread holds at
    most one step it hasn't superseded between two of the user's messages, its newest,
    and a step never moves the user's message by ending above it. Ending its start or
    session generation can end a step too, which the log doesn't say
    (`served_state.thread.progress_ends`)."""
    pending = None
    spoken_after: list[str] = []
    completed = {}
    timeline = sorted(
        [
            *spoken_messages(thread),
            *(turn for turn in thread["turns"] if turn.get("no_reply")),
        ],
        key=lambda m: m["seq"],
    )
    for message in timeline:
        if message["author"] != "agent":
            if pending is not None:
                spoken_after.append(pending)
            pending = None
            continue
        if pending is not None:
            completed[pending] = message
        if message.get("ephemeral"):
            pending = message["id"]
            continue
        completed.update((step, message) for step in spoken_after)
        pending, spoken_after = None, []
    return completed


def _thread_summaries(thread: dict, summaries: list) -> list[dict]:
    if not summaries:
        return []
    message_ids = [message["id"] for message in thread["msgs"]]
    positions = {identity: index for index, identity in enumerate(message_ids)}
    # Visit starts in message order. Only the last surviving fold can reach
    # the next start. Even a displaced summary still supersedes older ones
    # along its entire range, so keep the newest covering this start on top
    # of the heap. Expand only surviving ranges into message IDs.
    covering = []
    kept = []
    for event in sorted(summaries, key=lambda e: positions.get(e["from"], -1)):
        start = positions.get(event["from"])
        end = positions.get(event["through"])
        if start is None or end is None:
            continue
        while covering and covering[0][1] < start:
            heappop(covering)
        heappush(covering, (-event["seq"], end))
        if -covering[0][0] != event["seq"]:
            continue
        if kept and kept[-1][1] >= start:
            kept.pop()
        kept.append((start, end, event))
    return [
        {
            "id": event["id"],
            "seq": event["seq"],
            "from": event["from"],
            "through": event["through"],
            "covers": message_ids[start : end + 1],
            "text": event["text"],
            **({"label": event["label"]} if "label" in event else {}),
        }
        for start, end, event in kept
    ]


def unanswered_updates(thread: dict) -> list[dict]:
    """The user's updates in the thread the agent still owes an answer, oldest first:
    the spoken non-agent messages and rewrites still waiting in the thread's history
    (`settle`).

    Not the agent, rather than the user: `author` is an open string on every message
    contract, and the two the code writes are `user` and `agent`. A line from anywhere
    else therefore reads as owed an answer, which is the direction to err in — an
    unanswered word is invisible to everyone, while one answer too many costs a reply.

    A reaction is an update as words are, so a 👍 the user puts on the agent's answer
    hands the thread back and is settled either with a reply or quietly with
    `no_reply: true` (`events.md`, "Reactions"). Resolution does not enter here:
    `updates_to_answer` says which closings settle these. A user's edit is an update
    here (`exchange`), and only those still in the exchange can be owed.

    The newest of these is not always where the thread's answer goes: an owed action
    on a widget sent in the thread waits beside them, and where it came last the
    answer is addressed to it (`workflows.handed_over`)."""
    waiting = {turn["id"] for turn in settle(thread).waiting}
    return [
        message
        for message in exchange(thread)
        if message["author"] != "agent" and message["id"] in waiting
    ]


class Settlement(NamedTuple):
    """One of the agent's turns that settled inputs of the user's (`settle`)."""

    answer: dict
    # The inputs it settled, oldest first.
    turns: list


class Settled(NamedTuple):
    """A thread's history walked (`settle`): each of the agent's turns that settled
    inputs of the user's, in log order, the inputs still waiting, oldest first, and
    the place each input last entered the waiting list, taken back or not."""

    settlements: list[Settlement]
    waiting: list[dict]
    places: dict[str, int]


def settle(thread: dict) -> Settled:
    """Which of the user's inputs in a thread each of the agent's turns settled, and
    which still wait.

    The inputs are the user's turns and their actions on widgets sent in the thread,
    each at its place in the thread's history (`build_threads`, ``turns``). An agent
    turn whose `responds` names an input settles every input waiting at or before
    that input's place: a write at a reference goes in only while it names the
    thread's newest standing input (`thread.post_reply`), so it answers everything
    the thread held up to there. An input taken back before the answer, with its rewrites, is no part
    of what it settles, and one taken back after it leaves the settlement standing.
    An action an undo brings back enters again at the place it came back, whether it
    was still waiting or settled, so a write at the thread's newest input after it
    answers it. A reference names an input by id, so a write still holding the
    reference the action had before it changed and came back answers up to the
    later place too.
    A failure answer names its input as an answer does, so it settles here too;
    `is_answer` tells the two apart.

    The history comes from the log alone, so every reader settles a thread the same
    way, with a registry or without one. It holds every action on a widget sent in the
    thread, one that owes nothing included, such as a pick still waiting for its
    group's Done; `workflows` decides which waiting actions are owed."""
    settled = []
    waiting: OrderedDict[str, dict] = OrderedDict()
    places: dict[str, int] = {}
    # Each message → the ids of its rewrites still waiting, which leave with it.
    rewrites: dict[str, list[str]] = {}
    for turn in thread["turns"]:
        if "undoes" in turn:
            gone = turn["undoes"]
            for identity in [gone, *rewrites.pop(gone, ())]:
                waiting.pop(identity, None)
        elif turn["author"] != "agent":
            if turn["id"] in waiting:
                waiting.move_to_end(turn["id"])
            elif turn["kind"] == "edit":
                rewrites.setdefault(turn["message"], []).append(turn["id"])
            waiting[turn["id"]] = turn
            places[turn["id"]] = turn["seq"]
        elif (responds := turn.get("responds")) in places:
            taken = []
            while waiting and places[next(iter(waiting))] <= places[responds]:
                taken.append(waiting.popitem(last=False)[1])
            if taken:
                settled.append(Settlement(turn, taken))
    return Settled(settled, list(waiting.values()), places)


def unanswered_agent_turn(thread: dict) -> dict | None:
    """The newest update the agent owes an answer (`unanswered_updates`)."""
    owed = unanswered_updates(thread)
    return owed[-1] if owed else None


def updates_to_answer(thread: dict) -> list[dict]:
    """The updates the agent owes an answer now, in a closed thread as in an open one,
    oldest first (`unanswered_updates`).

    The user's resolve takes a thread off their list and settles nothing the agent
    owes in it. A request made before it stays owed, and the reply that answers it
    goes into the thread and leaves it closed unless it asks (`thread.post_reply`,
    `unannounced`).
    The user chose
    this over a resolve that dropped the request, which left nothing on the page
    saying the agent owed it; cancelling a request takes their words. Every other
    closing answers for the thread: the
    agent's own resolve, which says the thread wants no answer, and the user's
    answer on a widget whose `resolves` names the thread, the decision the agent
    offered them there. From such a closing until the thread reopens it owes
    nothing (``answered_by``), and reopening it puts the updates back.

    This reading says nothing about whether the user owes a word: an ordinary agent
    message may leave the thread awaiting nobody, while one holding a widget that
    asks, such as an `lf-options`, awaits the user. The browser does not receive it:
    each browser Thread's `leading` aggregates these updates with the workflows,
    questions and tasks open on the thread, so the panel, its filters and the margin read
    one answer to whose turn it is."""
    return [] if thread["answered_by"] else unanswered_updates(thread)


def unlined(thread: dict, through: int | None = None) -> list[dict]:
    """The user's updates waiting in `thread` (`unanswered_updates`), oldest first, while
    the thread stands open and the agent has said nothing in it since the oldest of
    them, by a message or a rewrite of one: a round that awaits the line fork's line
    (`forks`); else none.

    `through` reads the round as it stood at that seq, as the follower reads it as
    its newest turn arrived (`forks.look`) and a delivery as the message it carries
    did (`thread_context.batch_threads`). That reading counts the agent's messages
    alone: the fold keeps only a message's latest rewrite, so counting rewrites
    would let a later one change what an earlier moment read, and the follower and
    a delivery must read each round the same way for good. A rewrite counts where
    it matters, in the reading that decides whether the line goes in. A round whose
    waiting turns are all inline reaction chips (`is_reaction_chip`) needs no working
    line, so it returns empty."""
    if thread["resolved"]:
        return []
    waiting = [
        turn
        for turn in unanswered_updates(thread)
        if through is None or turn["seq"] <= through
    ]
    if not waiting or all(is_reaction_chip(turn, thread) for turn in waiting):
        return []
    if any(
        waiting[0]["seq"] < said and (through is None or said <= through)
        for message in spoken_messages(thread)
        if message["author"] == "agent"
        for said in (
            (message["seq"], message.get("edited", {}).get("seq", 0))
            if through is None
            else (message["seq"],)
        )
    ):
        return []
    return waiting


def thread_outlet(thread: dict) -> str | None:
    """The widget whose outlet holds this thread, by its root.

    An element anchor naming that widget and carrying nothing else, which is the
    runtime's `outletOf` and the thread a widget is offered an outlet of its own
    for (`ThreadSeat`). Narrower than any anchor naming the widget, deliberately:
    a quote anchor points into the widget's words rather than standing in the place
    it offers, and the user can see the difference — one is a note on a phrase, the
    other is the cell."""
    root = thread["root"]
    anchor = thread["anchor"]
    if root.get("about") or not anchor or len(anchor) != 1:
        return None
    return anchor.get("element")


def retractions(events: list, upto=None) -> dict:
    """id → the greatest revision that took it back, read from the `restated` of the
    event activating it (`revision_activation._replacement`)."""
    at = {}
    for event in events:
        if "restated" in event and (upto is None or event["revision"] <= upto):
            for named in event["restated"]:
                at[named] = max(at.get(named, 0), event["revision"])
    return at


def _report_stamps(events: list, upto):
    """Each report id a stamp through revision `upto` settles, with that stamp."""
    for event in events:
        if event["kind"] == "version" and (upto is None or event["revision"] <= upto):
            for identity in event.get("settles", []):
                yield identity, event


def report_settlements(events: list, upto=None) -> dict:
    """Report event id → the greatest revision whose stamp settled it."""
    at = {}
    for identity, stamp in _report_stamps(events, upto):
        at[identity] = max(at.get(identity, 0), stamp["revision"])
    return at


def contents(within: dict) -> dict:
    """id → the ids inside it, itself among them, from each id's enclosing ids."""
    inside = {}
    for identity, around in within.items():
        for holder in around:
            inside.setdefault(holder, {})[identity] = None
    return inside


def action_rests_on(event: dict, inside: dict) -> list:
    """Declared direct identities under the document's current containment.

    The event keeps the identities the command named, not their ancestor path.
    Moving a named element out of the owner therefore changes its applicability.
    Literal detail values never acquire identity by coinciding with an HTML id.
    An action that sends the widget's work (`sends`) names no part of it and rests on
    every element inside it. A decision on a proposal (`decides`) stands whatever a
    later version rewrites within what was proposed.
    """
    widget = event["widget"]
    held = inside.get(widget, {})
    named = (
        held if sends(event) else (i for i in event["meaning"]["depends"] if i in held)
    )
    return list(dict.fromkeys([widget, *named]))


def restated_under(event: dict, floors: dict, inside: dict) -> list:
    """The ids `event` rests on that a revision later than the one it was made on
    restated (`retractions`), which the page marks as rewritten under it."""
    return [
        identity
        for identity in action_rests_on(event, inside)
        if floors.get(identity, 0) > event["revision"]
    ]


def restated_reading(action: dict, restated: set) -> dict | None:
    """`action` as the revision that restated `restated`, ids it rests on, reads it,
    or None where the decision no longer applies.

    A decision recording a set of the widget's members (an `attribute` record, as an
    `lf-options` pick is) keeps every member the revision left alone, so a rewritten
    option leaves the rest of the pick, an emptied set still stands (what the user
    unpicked stays unpicked), and restating the widget itself leaves the set whole.
    The reading is the action without the rewritten members in its value, dependencies
    and `facts`, and without the answer it gave as a whole. Any other decision is of
    what the revision rewrote, as a draft's words or a suggestion's outcome are of the
    draft or the suggestion, so it no longer applies."""
    meaning = action["meaning"]
    if ((meaning.get("state") or {}).get("record") or {}).get("kind") != "attribute":
        return None
    value = action["detail"]["value"]
    if not restated & set(value):
        return action
    reading = {key: field for key, field in action.items() if key != "meaning"}
    reading["detail"] = {
        **action["detail"],
        "value": [member for member in value if member not in restated],
    }
    reading["meaning"] = {
        **{key: field for key, field in meaning.items() if key != "answer"},
        "depends": [i for i in meaning["depends"] if i not in restated],
    }
    reading["facts"] = {
        **action["facts"],
        **{
            key: {i: w for i, w in action["facts"][key].items() if i not in restated}
            for key in ("says", "names")
        },
    }
    return reading


def unsent(action: dict) -> bool:
    """Whether the action records work the user hadn't sent (`$verbs.unsent`), as the
    document they acted in declared its verb."""
    return action["facts"].get("sent") is False


def sends(action: dict) -> bool:
    """Whether the action sends what the user set across its widget, as Done on a
    multiple choice or a table and a form's send do. One about a single unit of the
    widget, as a launch in `lf-fleet` is, leaves the rest unsent."""
    meaning = action["meaning"]
    state = meaning.get("state")
    return bool(
        state
        and meaning["unit"] == action["widget"]
        and not (state["record"] or state["decides"] or unsent(action))
    )


def unsent_reading(action: dict, sent: dict | None) -> dict:
    """What of `action`, work the user hasn't sent, they have changed since `sent`, what
    they last sent there. An action that records its widget's values by name, as an
    `lf-playground` tune does, keeps the values that differ. A message about the widget
    carries this, and it is what a revision that restates the widget leaves, since the
    revision answers what they sent."""
    recorded = next(
        (
            name
            for name, schema in action["meaning"]["state"]["detail"][
                "properties"
            ].items()
            if "propertyNames" in schema
        ),
        None,
    )
    told = (sent or {}).get("detail", {}).get(recorded)
    if told is None:
        return action
    values = {
        name: value
        for name, value in action["detail"][recorded].items()
        if name not in told or told[name] != value
    }
    return {**action, "detail": {**action["detail"], recorded: values}}


class Change(NamedTuple):
    """One coordinate's winner before and after a step of an `InForce` walk."""

    coordinate: tuple
    before: dict | None
    after: dict | None


class InForce:
    """The actions in force at each owner-unit-verb coordinate, in log order, the
    last of them its winner, each as it stands.

    The one reading of which action decides a coordinate, and of what it decides, so
    every reader of liveness walks it: the projection fold, the threads a decision
    closes, memberships and a sampled page. A
    decision the log has taken back has to be absent everywhere at once: a reader
    that judged it alone, as `build_threads` settling a thread on a decision without
    asking would, brings a suggestion the next revision rewrote back pending with the
    thread it answered still filed away, and the user is never asked the question
    again.

    Each reader passes the events in its window to `step` in log order. An action stands from
    its admission until an undo withdraws it, and the latest action in force wins, one
    answering nothing included. A revision that restates an id reaches each action made
    on an earlier revision that rests on it, and each stands as the revision
    reads it (`restated_reading`): a set of members without the rewritten ones, or
    nowhere. The revision takes back only what it rewrote, so a coordinate never falls
    back to a decision the user replaced: a revision taking back a pick of b that
    replaced a pick of a leaves no pick, rather than a again. An undo of a decision
    still in force brings back the one before it, as the revision reads that one.

    The revision's floor reaches an action made on an earlier revision that arrives
    after it, as from a tab still showing that revision, the same way, though admission
    refuses one that would stand nowhere (`event_contracts.stale_decision_error`).

    A step reports a `Change` only where the winner moved: taking out an action
    that was not winning changes no coordinate's reading. A reached winner that still
    stands moves to its reading where the revision rewrote one of its members.

    A revision restating a widget leaves what the user has changed on it since they
    last sent it (`unsent_reading`), as it leaves a pick: its author was never told.

    Each step costs what it touches: a revision reaches the actions resting on what it
    restates through an index of them, never every action in force, a coordinate's
    winner is the tail of a linked order, which taking actions out leaves constant to
    reach, and an action leaves force once. A walk is therefore linear in the log
    however many actions one coordinate collects."""

    def __init__(self, within: dict):
        self.inside = contents(within)
        self.floors: dict[str, int] = {}
        self._at: dict[tuple, OrderedDict[str, dict]] = {}
        self._coordinate: dict[str, tuple] = {}
        # identity → the actions in force resting on it, in log order.
        self._resting: dict[str, OrderedDict[str, None]] = {}
        # Widget → what the user sent from it and hasn't taken back, in log order.
        self._sent: dict[str, OrderedDict[str, dict]] = {}

    def __contains__(self, identity: str) -> bool:
        return identity in self._coordinate

    def winner(self, coordinate: tuple) -> dict | None:
        actions = self._at.get(coordinate)
        return actions[next(reversed(actions))] if actions else None

    def winners(self) -> dict:
        """Coordinate → its winner, for every coordinate an action stands at."""
        return {
            coordinate: actions[next(reversed(actions))]
            for coordinate, actions in self._at.items()
            if actions
        }

    def unsent(self) -> list[dict]:
        """What the user has changed and not sent since: each winner that records such
        work, without the values they had already sent (`unsent_reading`)."""
        return [
            unsent_reading(winner, self._last_sent(winner["widget"]))
            for winner in self.winners().values()
            if self._waits(winner)
        ]

    def standing(self) -> dict[str, dict]:
        """Action id → the action as it stands, for every action in force."""
        return {
            identity: self._at[coordinate][identity]
            for identity, coordinate in self._coordinate.items()
        }

    def step(self, event: dict) -> list[Change]:
        if event["kind"] == "action":
            return self._admit(event)
        if event["kind"] == "undo":
            return self._withdraw(event["undoes"])
        if "restated" in event:
            return self._restate(event)
        return []

    def _admit(self, action: dict) -> list[Change]:
        """Stand `action` at its coordinate, as the revisions since the one it was made
        on read it."""
        widget = action["widget"]
        if sends(action):
            self._sent.setdefault(widget, OrderedDict())[action["id"]] = action
        restated = set(restated_under(action, self.floors, self.inside))
        reading = self._reading(action, restated) if restated else action
        if reading is None:
            return []
        coordinate = event_coordinate(action)
        before = self.winner(coordinate)
        self._at.setdefault(coordinate, OrderedDict())[action["id"]] = reading
        self._coordinate[action["id"]] = coordinate
        for identity in action_rests_on(reading, self.inside):
            self._resting.setdefault(identity, OrderedDict())[action["id"]] = None
        return [Change(coordinate, before, reading)]

    def _last_sent(self, widget: str) -> dict | None:
        sent = self._sent.get(widget)
        return sent[next(reversed(sent))] if sent else None

    def _waits(self, action: dict) -> bool:
        """Whether `action` records work the user hasn't sent since."""
        sent = self._last_sent(action["widget"])
        return unsent(action) and (sent is None or sent["seq"] < action["seq"])

    def _reading(self, action: dict, restated: set) -> dict | None:
        """`action` as a revision that restated `restated`, ids it rests on, reads it."""
        widget = action["widget"]
        if restated == {widget} and self._waits(action):
            return unsent_reading(action, self._last_sent(widget))
        return restated_reading(action, restated)

    def _withdraw(self, identity: str) -> list[Change]:
        """Take the action `identity` names out, where it stands."""
        coordinate = self._coordinate.get(identity)
        if coordinate is None:
            return []
        before = self.winner(coordinate)
        self._remove(identity)
        self._sent.get(coordinate[0], {}).pop(identity, None)
        after = self.winner(coordinate)
        return [Change(coordinate, before, after)] if after is not before else []

    def _restate(self, activating: dict) -> list[Change]:
        """Read every action made on an earlier revision that rests on what the
        revision `activating` names restates as that revision does, and raise its
        floors for actions admitted after it."""
        # Coordinate → each action reached there → the restated ids it rests on.
        hit: dict[tuple, dict[str, set]] = {}
        for identity in activating["restated"]:
            self.floors[identity] = max(
                self.floors.get(identity, 0), activating["revision"]
            )
            for action_id in self._resting.get(identity, {}):
                coordinate = self._coordinate[action_id]
                if self._at[coordinate][action_id]["revision"] < activating["revision"]:
                    hit.setdefault(coordinate, {}).setdefault(action_id, set()).add(
                        identity
                    )
        changes = []
        for coordinate, reached in hit.items():
            before = self.winner(coordinate)
            for action_id, ids in reached.items():
                action = self._at[coordinate][action_id]
                reading = self._reading(action, ids)
                if reading is None:
                    self._remove(action_id)
                elif reading is not action:
                    self._at[coordinate][action_id] = reading
                    for identity in ids.difference(
                        action_rests_on(reading, self.inside)
                    ):
                        self._resting[identity].pop(action_id, None)
            if (after := self.winner(coordinate)) is not before:
                changes.append(Change(coordinate, before, after))
        return changes

    def _remove(self, identity: str) -> None:
        coordinate = self._coordinate.pop(identity)
        action = self._at[coordinate].pop(identity)
        for rested in action_rests_on(action, self.inside):
            self._resting.get(rested, {}).pop(identity, None)
