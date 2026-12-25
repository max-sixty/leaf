"""Thread-scoped browser projection."""

from collections.abc import Callable

from leaf.base.files import stamped_version
from leaf.base.schema import agent_name
from leaf.log.action_words import about_element, thread_element
from leaf.log.events import (
    active_summaries,
    progress_completions,
    spoken_messages,
    thread_outlet,
    updates_to_answer,
)
from leaf.records.read_state import content_version, unread_content
from leaf.serving.served_state.wire import served_event


def _named(event: dict) -> dict:
    """One served thread event, an agent's carrying the name it is shown under
    (`agent_name`). Any other author's carries no `agent`, so the event stays the record
    its kind declares."""
    name, served = agent_name(event), served_event(event)
    return {**served, "agent": name} if name is not None else served


def unread_open_threads(threads: list[dict]) -> list[dict]:
    """Open threads of `browser_thread`'s threads holding words the user hasn't read
    (shared by `thread_counts` and page listings' `unread_threads`)."""
    return [thread for thread in threads if not thread["resolved"] and thread["unread"]]


def thread_counts(threads: list[dict]) -> dict:
    """What the floating panel's Threads tab counts of `browser_thread`'s threads
    (`threadCounts` in the runtime's `state/thread/model.js`): the ones still open, and
    of those the ones holding words the user hasn't read.
    `tests/thread_count_cases.json` holds both runtimes to the same cases."""
    return {
        "open": sum(not thread["resolved"] for thread in threads),
        "unread": len(unread_open_threads(threads)),
    }


def progress_ends(
    thread: dict, owed_since: int | None, runs: Callable[[dict], bool]
) -> dict[str, str | None]:
    """What ended each progress message `thread` no longer shows, by its id: the
    agent message that superseded it (`events.progress_completions`), or None where
    its work no longer holds (`runs`: its linked `start` is no longer active, or an
    unstarted step's session generation has ended, `activity.start_holds`) and no
    message of the user's said before it still waits on an answer (`owed_since`, the
    seq of the oldest one that does, or None). So a thread shows only its newest
    steps, and only while the work they belong to goes on.

    A step toward an answer still owed stands until the agent next speaks in its
    thread (`events.progress_completions`), whichever turn or session writes that, as
    the line a line fork writes for the session does (`forks.py`), which names no
    start of its own."""
    superseded = progress_completions(thread)
    ends: dict[str, str | None] = {}
    for message in spoken_messages(thread):
        if not message.get("ephemeral"):
            continue
        if (by := superseded.get(message["id"])) is not None:
            ends[message["id"]] = None if by.get("no_reply") else by["id"]
        elif (owed_since is None or owed_since > message["seq"]) and not runs(message):
            ends[message["id"]] = None
    return ends


def gone_element(thread: dict, held: dict) -> dict | None:
    """The element a thread is about (`about_element`), where the latest revision
    doesn't hold it, as the message that placed the thread on it recorded it
    (`thread_element`). `held` is the latest revision's ids (`WorkReading.within`),
    which every view keeps, so a view of an earlier revision that lacks an element a
    later revision added doesn't call it gone."""
    if about_element(thread) in held:
        return None
    return thread_element(thread)


def drawn_on(thread: dict, versions: list, revision: int) -> dict | None:
    """The version a thread's drawing was made on, where the view of `revision` doesn't
    show it: one from before the drawing, or from the first that changed its element
    (`source_history.undrawn`) on. None where the view does. `versions` are the events
    that put a revision live or stamp one."""
    root = thread["root"]
    if "drawing" not in root:
        return None
    drawn = root["revision"]
    ended = root.get("facts", {}).get("undrawn") or next(
        (
            event["revision"]
            for event in versions
            if root["id"] in event.get("undrawn", ())
        ),
        revision + 1,
    )
    if drawn <= revision < ended:
        return None
    name = next(
        event["activation"]
        for event in versions
        if "activation" in event and event["revision"] == drawn
    )
    return {
        "url": f"/revisions/{name}.html",
        "version": stamped_version(versions, drawn),
    }


def browser_thread(work, runs: Callable[[dict], bool]) -> list[dict]:
    """Serialize the thread history shared by every view of this log.
    Messages and closing events carry their canonical display name; unread state
    never becomes durable work authority.

    An agent's message whose current Markdown holds HTML carries `html`
    (`events.thread_structure`), which the browser draws as markup. A progress message
    the thread no longer shows carries `completed_by` (`progress_ends`), where `runs`
    says whether a step's work still holds. A thread carries `gone_element`
    (`gone_element`), so the page can name the element it is about where the latest
    revision doesn't hold it."""
    events, threads = work.events, work.threads
    reading = work.thread
    fragments = reading.structure.fragments
    unread = unread_content(events, threads, reading)
    summaries_for = active_summaries(events, threads)
    rendered_threads: list[dict] = []
    for thread_id, thread in threads.items():
        owed = updates_to_answer(thread)
        # A quiet answer can end a progress message even though only the raw
        # thread includes the answer.
        ends = progress_ends(thread, owed[0]["seq"] if owed else None, runs)
        messages = [
            {
                # Where its revision moved threads is each moved thread's `anchor`, and
                # the drawings it ended each say so in `drawn_on`.
                **{
                    k: v
                    for k, v in _named(message).items()
                    if k not in ("moved", "undrawn")
                },
                **({"html": True} if message["id"] in fragments else {}),
                "content_version": content_version(message),
                **(
                    {"completed_by": ends[message["id"]]}
                    if message["id"] in ends
                    else {}
                ),
            }
            for message in thread["msgs"]
        ]
        rendered_threads.append(
            {
                # A thread's turn, rewrite and closure histories are the server's to
                # read (`unanswered_updates`, `events.exchange`, `questions`), and its
                # root is the first of its messages.
                **{
                    key: value
                    for key, value in thread.items()
                    if key
                    not in (
                        "root",
                        "places",
                        "turns",
                        "edits",
                        "closings",
                        "answered_by",
                        "closed_by_user",
                    )
                },
                "msgs": messages,
                "resolved": thread["resolved"] and _named(thread["resolved"]),
                "gone_element": gone_element(thread, work.within),
                "outlet": thread_outlet(thread),
                "summaries": summaries_for[thread_id],
                "unread": unread[thread_id],
            }
        )
    return rendered_threads
