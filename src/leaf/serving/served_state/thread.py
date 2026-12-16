"""Thread-scoped browser projection."""

from collections.abc import Callable

from leaf.base.schema import agent_name
from leaf.log.events import (
    active_summaries,
    owed_turns,
    progress_completions,
    seat_root,
    spoken_turns,
)
from leaf.log.gesture_words import about_element, thread_element
from leaf.log.projection import ThreadMarkupReading
from leaf.records.read_state import content_version, unread_content
from leaf.serving.served_state.wire import browser_projection


def _named(event: dict) -> dict:
    """One served thread event, an agent's carrying the name it is shown under
    (`agent_name`). Any other author's carries no `agent`, so the event stays the record
    its kind declares."""
    name = agent_name(event)
    return {**event, "agent": name} if name is not None else event


def unread_open_threads(threads: list[dict]) -> list[dict]:
    """Open threads of `browser_thread`'s threads holding words the user hasn't read
    (shared by `thread_counts` and neighbor rows' `unread_threads`)."""
    return [thread for thread in threads if not thread["resolved"] and thread["unread"]]


def thread_counts(threads: list[dict]) -> dict:
    """What the Leaf panel's Threads tab counts of `browser_thread`'s threads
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
    the turn that wrote it has ended (`runs`, `activity.turn_runs`) and no message of
    the user's said before it still waits on an answer (`owed_since`, the seq of the
    oldest one that does, or None). So a thread shows only its newest steps, and only
    while the work they belong to goes on.

    A step toward an answer still owed stands until the agent next speaks in its
    thread (`events.progress_completions`), whichever turn or session writes that, as
    the line a line fork writes for the session does (`forks.py`), which names no
    turn of its own. The user chose that a
    step otherwise goes with its turn, rather than standing as the thread's last word
    until the agent next speaks there, and that owed work keeps the rule before, under
    which every step stood until then, even past its session's end, when its On it
    goes."""
    superseded = progress_completions(thread)
    ends: dict[str, str | None] = {}
    for message in spoken_turns(thread):
        if not message.get("ephemeral"):
            continue
        if (by := superseded.get(message["id"])) is not None:
            ends[message["id"]] = None if by.get("no_reply") else by["id"]
        elif (owed_since is None or owed_since > message["seq"]) and not runs(message):
            ends[message["id"]] = None
    return ends


def gone_element(thread: dict, held: dict) -> dict | None:
    """The element a thread is about (`about_element`), where the latest version
    doesn't hold it, as the message that placed the thread on it recorded it
    (`thread_element`). `held` is the latest version's ids (`WorkReading.within`),
    which every view keeps, so a view of an earlier version that lacks an element a
    later version added doesn't call it gone."""
    if about_element(thread) in held:
        return None
    return thread_element(thread)


def browser_thread(
    work, runs: Callable[[dict], bool]
) -> tuple[dict, ThreadMarkupReading]:
    """Serialize the shared thread-markup work reading, adding presentation only.
    Messages and closing events carry their canonical display name; unread state
    never becomes durable work authority.

    An agent's message whose current Markdown holds HTML carries `html`
    (`events.thread_structure`), which the browser draws as markup. A progress message the thread no longer shows carries `completed_by`
    (`progress_ends`), where `runs` says whether the turn that wrote an event still
    runs. A thread carries `gone_element` (`gone_element`), so the page can name the
    element it is about where the latest version doesn't hold it."""
    events, threads = work.events, work.threads
    reading = work.thread
    fragments = reading.structure.fragments
    unread = unread_content(
        events, threads, reading.thread_by_name, reading.thread_by_widget
    )
    summaries_for = active_summaries(events, threads)
    rendered_threads: list[dict] = []
    owed_since: dict[str, int | None] = {}
    for thread_id, thread in threads.items():
        owed = owed_turns(thread)
        owed_since[thread_id] = owed[0]["seq"] if owed else None
        messages = [
            {
                **_named(message),
                **({"html": True} if message["id"] in fragments else {}),
                "content_version": content_version(message),
            }
            for message in thread["msgs"]
        ]
        rendered_threads.append(
            {
                # A thread's turn, rewrite and closure histories are the server's to
                # read (`unanswered_turns`, `events.exchange`, `obligations`), and its
                # root is the first of its messages.
                **{
                    key: value
                    for key, value in thread.items()
                    if key
                    not in (
                        "root",
                        "turns",
                        "revisions",
                        "closings",
                        "answered_by",
                        "closed_by_user",
                    )
                },
                "msgs": messages,
                "resolved": thread["resolved"] and _named(thread["resolved"]),
                "gone_element": gone_element(thread, work.within),
                "seat": seat_root(thread),
                "summaries": summaries_for[thread_id],
                "unread": unread[thread_id],
            }
        )
    # Presentation keeps the raw messages so a surface can retain progress while the
    # message that ended it is held. `progress_ends` reads the unstripped thread so
    # quiet `--no-reply` settlements in `thread["turns"]` supersede earlier steps.
    for thread in rendered_threads:
        ends = progress_ends(threads[thread["id"]], owed_since[thread["id"]], runs)
        for message in thread["msgs"]:
            if message["id"] in ends:
                message["completed_by"] = ends[message["id"]]
    return (
        {
            "projection": browser_projection(
                reading.projection, scope="thread", within={}, floors={}
            ),
            "threads": rendered_threads,
        },
        reading,
    )
