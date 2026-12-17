"""Thread identity, the widgets thread messages send, and bounded delivery context."""

from collections.abc import Callable

from leaf.log.events import (
    InForce,
    ThreadStructure,
    active_summaries,
    build_threads,
    conversation_turns,
    event_coordinate,
    progress_completions,
    settle,
    spoken_turns,
    thread_structure,
    turn_message,
    unlined,
    widget_messages,
    withdrawn_ids,
)
from leaf.source.passages import enclosing_ids
from leaf.source.registry.kernel import kinds_declaring
from leaf.source.structure import SourceDocument


def thread_ids(events: list[dict]) -> set[str]:
    """The id of every thread the log holds: the namespace a declaration naming a
    thread (`resolves`, `data-sample-threads`) is checked against."""
    return set(thread_names(events).values())


def sample_events(
    document: SourceDocument, events: list[dict], selected: set[str]
) -> list[dict]:
    """Copy the selected thread closures the log holds into a child's log.

    The selection is authored markup naming records the log owns, and the document
    is what starts a page: one served before any thread stands in it — a first
    revision, or a page re-created from its source without the log it shipped beside
    — opens its samples the same as any other. So a thread the log does not hold
    reads here as absent and the child begins without it, rather than the
    template's declaration deciding whether the page works at all.

    That leaves a mistyped id to the one reader who can tell it from a page that has
    not been written into yet: `leaf-dev generate corpus` selects against a history it is
    generating from, where every declared thread exists by construction, and refuses
    one that names nothing."""
    names = thread_names(events)
    within = enclosing_ids(document)
    memberships = thread_memberships(
        events, names, thread_widgets(thread_structure(events), names), within
    )
    # A coordinate a selected thread's action stands at is copied whole, so the
    # child folds the same winner there: an action that changed no thread, such as
    # one replacing a decision that answered nothing, still decides the widget.
    coordinates = {
        event_coordinate(event)
        for event in events
        if event["kind"] == "action" and selected.intersection(memberships[event["id"]])
    }
    # The child has one revision, this document, so every copied event is made on
    # it. A revision's retractions are applied here rather than copied: what a later
    # revision took out of force stays behind, with the activations that took it and
    # anything undoing it, and the rest stands in the child as it stands in the log: a
    # pick a revision took an option out of is copied without it (`InForce`). An
    # action the user took back while it stood is copied with its undo.
    walk = InForce(within)
    withdrawn = set()
    for event in events:
        if event["kind"] == "action":
            walk.admit(event)
        elif event["kind"] == "undo":
            if event["undoes"] in walk:
                withdrawn.add(event["undoes"])
            walk.withdraw(event["undoes"])
        elif "restated" in event:
            walk.restate(event)
    standing = walk.standing()
    kept = standing.keys() | withdrawn
    copied = {}
    for event in events:
        kind = event["kind"]
        if kind == "version" or (kind == "action" and event["id"] not in kept):
            continue
        if (
            event["undoes"] in copied
            if kind == "undo"
            else selected.intersection(memberships[event["id"]])
            or (kind == "action" and event_coordinate(event) in coordinates)
        ):
            copied[event["id"]] = standing.get(event["id"], event)
    return [
        {
            **{
                key: value
                for key, value in event.items()
                if key not in {"seq", "activation", "replaced", "restated"}
            },
            **({"revision": 1} if "revision" in event else {}),
        }
        for event in copied.values()
    ]


def thread_message(events: list, thread: str, name: str) -> str:
    """The message an event written into `thread` names, when `name` reached it.

    `name` itself where it is a message of the thread, and otherwise the thread
    through its opening comment."""
    return name if thread_names(events).get(name) == thread else thread


def id_subject(
    events: list,
    page_widgets: set[str],
    thread_by_widget: dict,
    within: dict,
    name: str,
) -> dict | None:
    """The subject any id a command takes names: `{"kind": "widget", "id"}` for a
    widget on the page, `{"kind": "thread", "id"}` for a thread. None where it names
    neither.

    A thread is named by its own id, any message in it, a widget in its
    markup, or any other event whose history it is part of
    (`thread_memberships`). An event on a page widget, an action or a worker's report,
    names that widget, and an undo names what the event it withdraws named.
    Revisions and message markup refuse an id the log already gives an event
    (`ids-taken-by-events`), and each other's ids, but the log mints a new event's id
    clear only of other events' (`event_log.new_event_id`). So an id minted equal to
    one a revision already holds names both, and a widget on the page wins here."""
    if name in page_widgets:
        return {"kind": "widget", "id": name}
    names = thread_names(events)
    thread = names.get(name) or thread_by_widget.get(name)
    if thread is None:
        event = next((event for event in events if event["id"] == name), None)
        if event is None:
            return None
        if event.get("widget") in page_widgets:
            return {"kind": "widget", "id": event["widget"]}
        if event["kind"] == "undo":
            return id_subject(
                events, page_widgets, thread_by_widget, within, event["undoes"]
            )
        memberships = thread_memberships(events, names, thread_by_widget, within)
        thread = next(iter(memberships[name]), None)
    return {"kind": "thread", "id": thread} if thread is not None else None


def thread_names(events: list) -> dict:
    """Every name that reaches a thread → that thread's id.

    The names are the thread's own id and the id of each message in it, which a
    reply, edit, or resolve names. A thread's id is the id of the comment that
    opened it, and a reply's parent is a message admitted before it
    (`event_contracts._parent_error`).

    Two readings of the panel's own document resolve a message to its thread, and
    they must answer alike: an obligation and a question naming different threads for one
    message is a disagreement no reader could account for. (`build_threads` walks
    the same relation to a different end — the thread object itself, with its
    resolution — so it keeps its own walk.)"""
    names = {}
    for e in events:
        if e["kind"] == "comment":
            names[e["id"]] = e["id"]
        elif e["kind"] == "reply":
            names[e["id"]] = names[e["parent"]]
    return names


def placed_thread(event: dict, names: dict) -> str | None:
    """The thread this event places at its `anchor`, or None for one that leaves
    every thread where it stands. `names` is `thread_names`.

    A comment opens its thread where it points, a `reanchor` moves the thread it
    names, and an agent's reply carrying `anchor` moves its own thread. Of these,
    only the opening comment can be taken back (`$events`): a reply's
    `anchor` is the agent's, and a `reanchor` is bookkeeping. (`build_threads` makes
    the same moves along with what each changes about the thread, so it keeps its
    own walk.)"""
    kind = event["kind"]
    if kind == "comment":
        return event["id"]
    if kind == "reanchor":
        return event["thread"]
    if kind == "reply" and "anchor" in event:
        return names[event["parent"]]
    return None


def thread_widgets(structure: ThreadStructure, names: dict) -> dict:
    """Widget id → the thread whose message markup holds it.

    The relation on its own, apart from `thread_markup_reading`, which carries it
    alongside the records and words a vocabulary supplies. A caller needing only
    this relation does not load a registry to reach it. It takes the two readings
    rather than the log, so the caller that already holds them does not parse
    every fragment a second time."""
    return {
        widget: names[message]
        for widget, message in widget_messages(structure).items()
        if message in names
    }


def event_threads(event: dict, names: dict, widgets: dict) -> list:
    """The threads one event belongs to — empty for news about the page.

    Every kind that belongs to a thread names it differently, and none of them
    names it outright: a message through the message it answers, a resolve
    through any name in `thread_names`, an action two ways at once. One reading
    of that relation, so a delivery and a projection cannot put the same event
    in different threads.

    An action on a sent widget belongs to the thread whose markup
    supplied its contract. An action also belongs to the thread it settles,
    which admitted `meaning.answer` names — the same key `build_threads` folds on to close
    one. Those are usually different threads and often only the second exists: the
    shipped settling verb is `lf-suggestion`'s decide, whose widget stands on the
    page and in no thread at all. Reading the widget alone left the action
    that closes a thread as the one action arriving with nothing behind it.

    A `report` carries a widget too and belongs to no thread: `reports.cmd_report`
    validates its target against the active revision's own elements, so one
    can never name a widget an agent sent."""
    kind = event["kind"]
    if kind in kinds_declaring("message"):
        named = [names.get(event["id"])]
    elif kind == "edit":
        named = [names.get(event["message"])]
    elif kind in {"summary", "thread_title", "reanchor"}:
        named = [event["thread"]]
    elif kind in {"resolve", "unresolve"}:
        named = [names.get(event["parent"])]
    elif kind == "action":
        named = [widgets.get(event["widget"]), event["meaning"].get("answer")]
    else:
        return []
    return [thread for thread in dict.fromkeys(named) if thread]


def thread_memberships(
    events: list, names: dict, widgets: dict, within: dict
) -> dict[str, list[str]]:
    """Event id → every thread whose history that event changes.

    Leaf owns the relation because each event kind names its thread in a
    different way (`event_threads`), and some change a thread without naming it at
    all: an action, undo, or revision that changes which action wins a
    coordinate (`InForce`) changes the threads the winner before and after it
    answer. A later action supersedes the answer there, its undo restores it, and a
    revision restating what the answer rests on reopens the answer's thread. An undo
    also inherits the membership of the event it withdraws.

    This is the shared join for wait delivery, sampled thread closures, and the
    browser state, which serves it so the browser files an unsent undo or action
    with the logged event it withdraws or replaces. Current resolution still
    comes from `build_threads`, which reads the same winners; membership says which
    raw records explain that fold rather than becoming another state projection.
    Read state and the history feed read the direct relation, `event_threads`: an
    update the user made in a thread, rather than every thread it changed.
    """
    memberships: dict[str, list[str]] = {}
    in_force = InForce(within)
    for event in events:
        kind = event["kind"]
        if kind == "undo":
            named = memberships.get(event["undoes"], [])
            changes = [in_force.withdraw(event["undoes"])]
        else:
            named = event_threads(event, names, widgets)
            changes = (
                [in_force.admit(event)]
                if kind == "action"
                else in_force.restate(event)
                if "restated" in event
                else []
            )
        named = [
            *named,
            *(
                answer
                for change in changes
                if change is not None
                for winner in (change.before, change.after)
                if winner is not None and (answer := winner["meaning"].get("answer"))
            ),
        ]
        memberships[event["id"]] = list(dict.fromkeys(named))
    return memberships


# What one message is, to a wait consumer holding no page: who said it, when, what they
# said, any widget in it included, and the id an answer names. `seq` is the log
# position, which is also what marks a message as already delivered. `ts` is when it
# was said: a reply says what was true when it was sent ("I'm building it now"), so a
# reader needs its moment as well as its order. A
# `suggestion` is the user proposing exact replacement words rather than
# describing a change, and the loop owes it a different answer — taken verbatim,
# or declined with a reason — so a digest that dropped the flag rendered it as
# ordinary prose and lost the obligation with it.
MESSAGE_FIELDS = (
    "id",
    "seq",
    "ts",
    "author",
    "agent",
    "text",
    # Where the message placed the thread: the opening comment's anchor is what the
    # thread is about, wherever a revision or a reply has moved it since.
    "anchor",
    "ephemeral",
    # A reaction says its emoji where a message in words says its text.
    "emoji",
    "drawing",
    "suggestion",
    # What the user had on screen as they wrote a message with no passage, which is
    # where its "this one" points once the batch that carried it is gone.
    "viewing",
    "edited",
    # A message the user took back while something stood on it, which keeps its
    # place with nothing in it (`events.build_threads`).
    "withdrawn",
)

# How much of one thread a wait digest carries: the earliest remaining message
# (the opening comment unless a summary folds it) and the most recent, being
# what a new one answers. `leaf page state <page> <message>` pages through the
# exchange when a reader needs the middle.
#
# The bound is the point. A delivery reprints the entire thread every time,
# because the agent it is for may hold none of it — so unbounded, the header
# grows with the thread until it alone outgrows the output it prints
# into. That is the one shape acknowledgement cannot recover from: the ack rule
# says to rerun with more capacity, and a rerun prints the same oversize header,
# so nothing can ever be acked and the wait repeats forever. A fork's prompt has no
# such output to outgrow and the fork can't page, so it takes each thread whole
# (`batch_threads`).
SHOWN = 8

# What one action on a sent widget is, unfolded. `author` for the same reason a
# message carries one: who did it is part of what happened, and the alternative
# is this reading asserting that only the user ever can.
ACTION_FIELDS = ("id", "seq", "author", "widget", "verb", "detail")


def ends_kept(items: list, pin: frozenset = frozenset()) -> list:
    """The first, anything pinned, and the most recent, where a run outgrows
    `SHOWN`.

    A pin outranks the bound because some of what the bound would drop is what
    the rest is read against. Pins come from the actions the same digest
    carries, which the bound has already capped, so the whole stays bounded at
    twice `SHOWN`."""
    if len(items) <= SHOWN:
        return items
    keep = {0, *range(len(items) - SHOWN + 1, len(items))}
    keep |= {i for i, item in enumerate(items) if item.get("id") in pin}
    return [items[i] for i in sorted(keep)]


def thread_digest(
    thread: dict,
    messages: list | None = None,
    pin: frozenset = frozenset(),
    *,
    whole: bool = False,
) -> dict:
    """One thread as a reader away from the panel needs it: its current page
    location, who closed it, and what was said, each message with the anchor it
    carried, so the opening comment's names what the thread is about wherever a move
    has put it.

    `messages` defaults to the thread's full history; callers filter out events
    the batch already carries or messages the panel hides before handing them
    here, leaving this function only the `SHOWN` bound (`ends_kept`).
    `batch_threads` fills `elided` with the final omitted message and action
    counts."""
    kept = thread["msgs"] if messages is None else messages
    shown = kept if whole else ends_kept(kept, pin)
    return {
        "id": thread["id"],
        "title": thread["title"],
        "anchor": thread["anchor"],
        # Who closed it, or null for a thread still open — a thread an agent
        # closed is one the user may never have answered.
        "resolved": thread["resolved"] and thread["resolved"]["author"],
        "elided": {"messages": 0, "actions": 0},
        "messages": [
            {key: m[key] for key in MESSAGE_FIELDS if key in m} for m in shown
        ],
    }


def summary_hint(thread: dict, summaries: list) -> dict | None:
    """The range Leaf suggests summarizing in `thread`, whose summaries in force are
    `summaries`, as `{"from", "through"}`, or None where none is worth suggesting.

    It keeps the newest exchange verbatim, and is offered for the earliest run of
    uncovered messages before it that is long enough to suggest. A run passes over
    progress, which the thread never draws as a message (`_gapless`).
    The hint spans that run and every summary in force among the older
    messages, so a summary that follows it replaces them and the thread keeps one
    summary of its earlier discussion, rather than gaining one more beside the last
    each time a run grows long enough. A fold of progress alone counts too. Its ends
    are messages the thread still says, which a summary's own `from` may no longer
    be once the user took that message back. It is widened over any message it would
    leave in full above a summary (`_gapless`), so a short stretch the agent kept in
    full above a later summary doesn't stop every later hint. The agent chooses the
    range, and may keep such a message in full where the user still needs its words."""
    covered = {identity for summary in summaries for identity in summary["covers"]}
    prefix = {message["id"] for message in conversation_turns(thread)[:-2]}
    ids = [message["id"] for message in thread["msgs"]]
    at = {identity: index for index, identity in enumerate(ids)}
    runs = []
    run = []
    for message in thread["msgs"]:
        if message["id"] in covered:
            if run:
                runs.append(run)
                run = []
        elif message["id"] in prefix:
            run.append(message)
    if run:
        runs.append(run)
    candidate = next(
        (
            run
            for run in runs
            if len(run) >= 2
            and (
                len(run) >= 4
                or sum(len(message.get("text", "")) for message in run) >= 2000
            )
        ),
        [],
    )
    if not candidate:
        return None
    inside = covered | {message["id"] for message in candidate}
    bound = max(at[identity] for identity in prefix)
    span = [
        message["id"]
        for message in spoken_turns(thread)
        if message["id"] in inside and at[message["id"]] <= bound
    ]
    start, end = span[0], span[-1]
    folded = {"covers": ids[at[start] : at[end] + 1]}
    standing = [
        summary
        for summary in summaries
        if not set(summary["covers"]).intersection(folded["covers"])
    ]
    start, end = _gapless(thread, [*standing, folded], start, end)
    return {"from": start, "through": end}


def _gapless(thread: dict, summaries: list, start: str, end: str) -> tuple[str, str]:
    """The range from `start` through `end`, where `summaries` are those in force once
    it stands, widened over every message they leave in full above the last drawn
    summary, apart from the opening message, which says what the thread is about.

    A message counts where the panel draws it whole: a turn of the conversation no
    summary covers (`conversation_turns`). Progress doesn't, since the panel draws at
    most a thread's newest step, as its working message rather than a message a
    summary folds (`events.progress_completions`). Only `covers` is read of each
    summary."""
    covered = {identity for summary in summaries for identity in summary["covers"]}
    spoken = spoken_turns(thread)
    drawn = conversation_turns(thread)
    last = max(
        (at for at, message in enumerate(drawn) if message["id"] in covered),
        default=0,
    )
    left = [
        message["id"]
        for message in drawn[:last]
        if message["id"] != thread["id"] and message["id"] not in covered
    ]
    position = {message["id"]: at for at, message in enumerate(spoken)}
    reach = [position[identity] for identity in (start, end, *left)]
    return spoken[min(reach)]["id"], spoken[max(reach)]["id"]


def batch_threads(
    events: list,
    batch: list,
    within: dict,
    *,
    whole: bool = False,
    beside_line: bool = False,
) -> list:
    """The threads a delivered batch lands in, with what was said before it.

    Every named thread carries its current metadata, even when the batch
    contains all of its messages. An event alone does not carry its title.
    A reply names the message it
    answers, an action its widget and whatever it settles, an undo an event.
    Those ids are the session's own memory of the exchange, and a session that
    has compacted, or one picking the page up, no longer holds it — so the news
    arrives with nothing behind it and the reply goes out against half a
    thread. The envelope carries the rest, once per thread however many of
    its events the batch holds, and leaves out the batch's own messages because
    they follow on the next lines.

    A widget an agent sent is part of the thread too, so `actions` carries
    what the user did to one: without it the question reaches the agent and
    the answer does not, and the reply reopens something already settled.
    `page state` gets none of these, because it folds them into its own `state`
    list with the thread named, and one fact read twice in one object is a fact
    that can differ from itself.

    `within` is the active revision's containment, which the caller reads without
    a vocabulary. A delivery may not raise, and loading a page's registry is a
    gate — a page whose own declarations no longer validate over its layer fails
    it by design — but containment was never the vocabulary's to answer. Folding
    with no page at all was the alternative, and it would show a settlement a
    floor had taken back as still in force, and a superseder taken back the same way
    as masking one: the user sees their question reopened while the agent is
    told it was answered, and neither side can see the disagreement.

    The actions are unfolded because folding wants the declarations that say
    what a verb's unit is, and they need no window: no revision bounds thread
    markup and no retraction floor reaches it, and undo is the whole of what
    unseats one.

    `whole` carries every message and action, for a reader that can't page
    through the rest, as a fork can't (`forks.line_prompt`). Otherwise, when every
    event in `batch` belonging to a thread is `resolve`, the digest keeps only
    inputs the agent still owes (`settle.waiting` when not `answered_by`, with each
    owed widget action's declaring message pinned) and omits settled messages,
    summaries, settled widget actions, and `summary_hint`, recording the omitted
    counts in `elided`. `beside_line` says that
    a follower lists line forks for the session the batch goes to (`leases.lane_up`),
    each with a fork beside it that summarizes its thread (`summary_fork`)."""
    names = thread_names(events)
    structure = thread_structure(events)
    widgets = thread_widgets(structure, names)
    memberships = thread_memberships(events, names, widgets, within)
    named = dict.fromkeys(
        thread for event in batch for thread in memberships[event["id"]]
    )
    # The widgets in each thread that the batch's own actions name, and the messages
    # whose markup declares each id.
    acted_in: dict[str, set] = {}
    for event in batch:
        if event["kind"] == "action" and (thread := widgets.get(event["widget"])):
            acted_in.setdefault(thread, set()).add(event["widget"])
    declaring: dict[str, list] = {}
    for sent, fragment in structure.fragments.items():
        for identity in fragment.by_id:
            declaring.setdefault(identity, []).append(sent)
    threads = build_threads(events, within)
    delivered = frozenset(event["seq"] for event in batch)
    withdrawn = withdrawn_ids(events)
    actions_by_thread: dict = {}
    for event in events:
        if (
            event["kind"] == "action"
            and event["id"] not in withdrawn
            and event["seq"] not in delivered
            and (thread := widgets.get(event["widget"]))
        ):
            actions_by_thread.setdefault(thread, []).append(
                {key: event[key] for key in ACTION_FIELDS}
            )
    # An action names a widget, and what that widget asked lives only in the
    # message that sent it — page markup is a file read away, thread markup is
    # nowhere but the log. So the message declaring a widget any carried or
    # delivered action names is pinned past the bound; eliding it leaves an
    # action naming ids nothing in the envelope spells out, which is the defect
    # this whole reading exists to fix, surviving in the long-thread case.
    summaries_for = active_summaries(events, threads)
    carried = []
    for t in named:
        if t not in threads:
            continue
        summaries = summaries_for[t]
        prior = [m for m in threads[t]["msgs"] if m["seq"] not in delivered]
        in_thread = [event for event in batch if t in memberships[event["id"]]]
        resolve_only = (
            not whole
            and bool(in_thread)
            and all(event["kind"] == "resolve" for event in in_thread)
        )
        if whole:
            acted = actions_by_thread.get(t, [])
            spoken_for = {a["widget"] for a in acted} | acted_in.get(t, set())
            pin = frozenset(
                sent for widget in spoken_for for sent in declaring.get(widget, ())
            )
            digest = thread_digest(threads[t], prior, pin, whole=True)
        elif resolve_only:
            # Closing a thread settles nothing the agent still owes (`settle.waiting`
            # when not `answered_by`), so keep any unanswered turns, rewrites, or
            # thread-widget actions (pinning their declaring messages) while omitting
            # settled history and summaries.
            completed = frozenset(progress_completions(threads[t]))
            waiting = [] if threads[t]["answered_by"] else settle(threads[t]).waiting
            waiting_actions = {
                turn["id"] for turn in waiting if turn["kind"] == "action"
            }
            acted = ends_kept(
                [a for a in actions_by_thread.get(t, []) if a["id"] in waiting_actions]
            )
            spoken_for = {a["widget"] for a in acted} | acted_in.get(t, set())
            pin = frozenset(
                sent for widget in spoken_for for sent in declaring.get(widget, ())
            )
            waiting_msgs = {
                turn_message(turn) for turn in waiting if turn["kind"] != "action"
            } | pin
            kept = [m for m in prior if m["id"] in waiting_msgs]
            digest = thread_digest(threads[t], kept, pin)
            digest["elided"]["messages"] = sum(
                1 for m in prior if m["id"] not in completed
            ) - len(digest["messages"])
            summaries = []
        else:
            acted = ends_kept(actions_by_thread.get(t, []))
            spoken_for = {a["widget"] for a in acted} | acted_in.get(t, set())
            pin = frozenset(
                sent for widget in spoken_for for sent in declaring.get(widget, ())
            )
            completed = frozenset(progress_completions(threads[t]))
            summarized = {
                identity for summary in summaries for identity in summary["covers"]
            }
            visible = [
                m
                for m in prior
                if m["id"] not in completed
                and (m["id"] not in summarized or m["id"] in pin)
            ]
            digest = thread_digest(threads[t], visible, pin)
            # Count every omitted non-progress message (both folded into
            # `summaries` and dropped by `SHOWN`) so an agent answering a
            # follow-up about a folded passage still sees that history is
            # omitted and reachable via `leaf page state`.
            digest["elided"]["messages"] = sum(
                1 for m in prior if m["id"] not in completed
            ) - len(digest["messages"])
        digest["summaries"] = summaries
        # A thread whose newest message in the batch came to a round that awaited a
        # line (`events.unlined`) is one a fork beside that round's line fork
        # summarizes, so the hint is the fork's, and the session isn't asked to
        # spend a step on it too.
        newest = in_thread[-1]
        forked = beside_line and any(
            turn["id"] == newest["id"]
            for turn in unlined(threads[t], through=newest["seq"])
        )
        if (
            not resolve_only
            and not forked
            and (hint := summary_hint(threads[t], summaries))
        ):
            # The range only: what the agent does with it is a `handling` clause.
            digest["summary_hint"] = hint
        digest["elided"]["actions"] = len(actions_by_thread.get(t, [])) - len(acted)
        digest["actions"] = acted
        carried.append(digest)
    return carried


def unsent_at_messages(
    events: list, batch: list, within: dict, unsent: Callable[[dict], bool]
) -> dict[str, list]:
    """Input id → the unsent work in force when the user wrote it, on each widget
    their words were about, for the batch's messages and edits that had any.

    Unsent work (`$verbs.unsent`) asks for nothing, so no batch carries it, and a
    message about a playground's preview would reach the agent without the settings
    the preview showed; current state may hold later ones. `unsent` says whether an
    action's verb declares it, which takes the page's vocabulary.

    A message is about the widgets enclosing its thread's anchor as it stood then,
    in the live page's containment, and about the widgets sent in its thread. An
    edit is the user speaking again, so it reads its message's thread at its own
    position. Two walks read the log at each input rather than at the end. The first
    reads where the input's thread was anchored: at the last event that placed it
    (`placed_thread`). No undo before the input can have taken that event back: the
    only placement an undo withdraws is a thread's opening comment, and admission
    keeps an input's thread in force (`event_contracts._parent_error`,
    `_edit_error`). A comment withdrawn after the input still counts, as it stood
    then. The second walk is the one `thread_memberships` makes, so an action withdrawn
    after an input still counts and one withdrawn before it doesn't. The walk keeps,
    for each widget, the coordinates whose winner records unsent work, updated at
    each step that moves a winner, so an input reads only the work it carries, in
    the order `InForce.winners` keeps it."""
    spoken = [
        event
        for event in batch
        if event["author"] == "user"
        and (event["kind"] in kinds_declaring("message") or event["kind"] == "edit")
    ]
    if not spoken:
        return {}
    names = thread_names(events)
    sent = {}
    for widget, holder in thread_widgets(thread_structure(events), names).items():
        sent.setdefault(holder, set()).add(widget)
    inputs = {
        event["id"]: names.get(
            event["message"] if event["kind"] == "edit" else event["id"]
        )
        for event in spoken
    }
    anchors = {}
    about = {}
    for event in events:
        if (thread := placed_thread(event, names)) is not None:
            anchors[thread] = event.get("anchor") or {}
        if event["id"] in inputs:
            thread = inputs[event["id"]]
            section = anchors.get(thread, {}).get("section")
            about[event["id"]] = set(within.get(section, ())) | sent.get(thread, set())
    if not any(about.values()):
        return {}
    in_force = InForce(within)
    first = {}
    unsent_at = {}

    def moved(change) -> None:
        if change is None:
            return
        coordinate = change.coordinate
        first.setdefault(coordinate, len(first))
        held = unsent_at.setdefault(coordinate[0], {})
        if change.after is not None and unsent(change.after):
            held[coordinate] = change.after
        else:
            held.pop(coordinate, None)

    found = {}
    for event in events:
        if (widgets := about.get(event["id"])) and (
            standing := sorted(
                (
                    item
                    for widget in widgets
                    for item in unsent_at.get(widget, {}).items()
                ),
                key=lambda item: first[item[0]],
            )
        ):
            found[event["id"]] = [
                {key: action[key] for key in ACTION_FIELDS}
                for _coordinate, action in standing
            ]
        kind = event["kind"]
        if kind == "action":
            moved(in_force.admit(event))
        elif kind == "undo":
            moved(in_force.withdraw(event["undoes"]))
        elif "restated" in event:
            for change in in_force.restate(event):
                moved(change)
    return found
