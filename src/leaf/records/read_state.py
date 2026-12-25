"""Whether the page's one user has taken in each piece of agent content.

The log owns the fact, and this module is its one reading. A message's original id and
each later edit id name distinct content versions. Content needs evidence the user
took it in unless it is progress. Two kinds of read evidence count:

- a `read` event naming that exact version, which the browser posts when its visible
  body, or a summary folding it, has been shown to the user;
- an update made in the version's thread and logged after the version, which is
  the thread the update names (`thread_context.event_threads`): a reply or reaction,
  a resolve or reopen, an action on a widget a message of that thread
  carries, and an action whose admitted answer closes the thread, such as accepting
  the page suggestion it asked for. Answering, resolving and replying are all things
  a user does with what the thread says, so each implies they have read it as it
  then stood.

Only the thread an update names counts. Delivery also files an update under threads it
changes without naming them (`thread_context.thread_memberships`): a later decision
on a suggestion that had answered a thread, or the `undo` of an answer. Neither
shows the user what the thread says, so neither is evidence here. Nor is their edit of a
message of their own, during which an answer can arrive out of sight. An update the user
took back is no evidence either, as it is none for every other fold over the
current log.

A progress message (`ephemeral`) is never unread. The thread draws its newest step
as one dim line, its working message, not as a reply, until the agent's next message
or the end of its work ends it, as `served_state.thread.progress_ends` says. The
answer itself needs read evidence. An edit to other content
is a new version needing fresh evidence. Writing a summary marks nothing read; the
user reading it does, through that `read` event. Unread is independent of turn-taking and of the
user's outstanding work: reading never answers a question, and answering one does
mark it read.

The page itself is agent content too, one revision at a time. A `seen` event names the
newest live revision a tab showed the user while they were there (the document visible
and focused, the evidence a message's exposure waits for too), posted as they leave
it, and `seen_revision` is the newest one any tab named.
A hosted copy serves none (`served_state.page`), since its reader is not the page's
user. It needs no exposure of each passage, as a message's read does: a reader comes
back to a page to see what moved, and how much moved since then (host/since-seen.js) is the
evidence's whole use. A page has one user, so like `read` it names no account and holds across tabs and
browsers.
"""

from math import inf

from leaf.base.findings import Finding
from leaf.log.projection import ThreadMarkupReading
from leaf.log.thread_context import event_threads
from leaf.source.registry.kernel import kinds_declaring


def user_message_content(event: dict) -> bool:
    """Whether an admitted message contains agent content the user can encounter.

    Failure replies are content too: they tell the user why a response failed,
    even though they are not substantive answers, and so is an agent's emoji.
    Quiet `--no-reply` settlements carry no content for the user to read.
    Unadmitted stream placeholders are not content versions in the page log.
    """
    return (
        event["kind"] in kinds_declaring("message")
        and event["author"] == "agent"
        and not event.get("no_reply")
    )


def content_version(message: dict) -> str:
    """The id naming a message's current content: its latest edit, else itself."""
    return message.get("edited", {}).get("id", message["id"])


def content_versions(events: list[dict]) -> dict[str, set[str]]:
    """Every exact version a `read` event may name, including superseded edits."""
    versions = {
        event["id"]: {event["id"]} for event in events if user_message_content(event)
    }
    for event in events:
        if event["kind"] == "edit" and event["message"] in versions:
            versions[event["message"]].add(event["id"])
    return versions


def read_contract_error(event: dict, events: list[dict]) -> Finding | None:
    """Reject a `read` event naming no admitted content version."""
    if event["kind"] != "read":
        return None
    versions = content_versions(events)
    for item in event["messages"]:
        if item["version"] not in versions.get(item["message"], ()):
            return Finding("unknown-content-version", values=dict(item))
    return None


def unread_content(
    events: list[dict], threads: dict, reading: ThreadMarkupReading
) -> dict[str, dict[str, str]]:
    """Each thread's agent content versions the user has not taken in, each by the
    message it is a version of, in log order. A message has one current version, so
    a reading of one message adds or drops one entry.

    `threads` and `reading` are the thread history and markup of the same log.
    """
    marked = set()
    latest_move: dict[str, int] = {}
    withdrawn = reading.structure.withdrawn
    for event in events:
        if event["kind"] == "read":
            marked.update(
                (item["message"], item["version"]) for item in event["messages"]
            )
            continue
        if (
            event["author"] != "user"
            or event["kind"] == "edit"
            or event["id"] in withdrawn
        ):
            continue
        for thread_id in event_threads(
            event, reading.thread_by_name, reading.thread_by_widget
        ):
            latest_move[thread_id] = event["seq"]
    unread = {}
    for thread_id, thread in threads.items():
        moved = latest_move.get(thread_id, 0)
        unread[thread_id] = {
            message["id"]: version
            for message in thread["msgs"]
            if user_message_content(message)
            and not message.get("ephemeral")
            and message.get("edited", {}).get("seq", message["seq"]) > moved
            and (message["id"], version := content_version(message)) not in marked
        }
    return unread


def seen_revision(events: list[dict], before: float = inf) -> int | None:
    """The newest revision a `seen` event names, older than revision `before` where it
    is given, or None where no tab showed one."""
    return max(
        (
            event["revision"]
            for event in events
            if event["kind"] == "seen" and event["revision"] < before
        ),
        default=None,
    )
