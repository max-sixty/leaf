"""Model completions a page server asks of a session's hooks module or extension
(`hooks/claude-code.ts`, `hooks/pi.ts`), which makes the call on the session's
own model client and credentials and hands the reply back.

A page server can't reach the module or extension directly, so each request is a
record among the session's own files in the state home (`session_file`). The page
server writes the record, reads it again every `POLL_S` until the reply is in it
or its deadline passes, and then removes it (`ask`). It polls because a page
server holds no native filesystem subscription (`file_changes`), and a request
lasts only as long as the model takes.

The session's pages follower (`hooks.cmd_pages`) waits on the session's records
(`watch`), and lists each request as soon as it is written, as an instruction to
the module or extension (`listed`, `carrier.py`), apart from the pages it lists:
a page the agent closed is left off that list, yet its claim still names the
session, whose model titles the page's new threads. The module or extension makes
the completion and reports the reply to Leaf with `leaf hook --fork`, which
writes it into the record (`replied`). Python writes the request and reads the
reply; the module or extension only carries both.

The follower stops listing a request once its deadline passes. A reply that arrives
after its page server stopped waiting finds no record and is dropped, under the
session's completions lock. A record outlives its request only when its page server
died while waiting, and goes with the session's other files once the session has
ended and no claim names it (`sessions.end_session`). A session whose host
process isn't running answers nothing, and its requests fail at their deadline,
though its claim can stay active (`ClaudeCodeHarness.lifetime`): the desktop app
stops its sessions to install an update, and starts one again only when the user
opens it, and a background job's worker retires an hour after the job goes idle,
until the job's next wake.
"""

import fnmatch
import time
import uuid
from pathlib import Path
from typing import TYPE_CHECKING

from leaf.agents.carrier import complete
from leaf.base.leases import carrier_path, release_lease, take_wait_lease
from leaf.base.state import Record, described, flocked, object_schema, session_file

if TYPE_CHECKING:
    from leaf.log.file_changes import FileChanges

# How often a waiting page server reads its request again.
POLL_S = 0.05
# How much of a request's time limit is left after the model's own, for the relay
# through the pages follower, the module and the step that writes the reply.
GRACE_S = 5.0

COMPLETION = Record(
    "completion",
    described(
        "A model completion a page server asks of a session, in the state "
        "home's `sessions/<digest>.completion.<id>`, which Leaf's hooks module "
        "or extension makes and replies to (`completions`).",
        object_schema(
            {
                "request": described(
                    "The completion request payload for the session's hooks module "
                    "or extension.",
                    {"type": "object"},
                ),
                "deadline": described(
                    "When the page server stops waiting, in POSIX seconds.",
                    {"type": "number"},
                ),
            },
            {
                "reply": described(
                    "What the model call came to, as the module or extension "
                    "reports it: the answer's `text` (and `model` when the "
                    "session selects it), or why there is none (`failed`, with "
                    "the HTTP `status` of an API error), its `usage` and "
                    "`elapsed_ms`.",
                    {"type": "object"},
                )
            },
        ),
    ),
    since=43,
)


def _path(session_id: str, completion: str) -> Path:
    return session_file(session_id, f"completion.{completion}")


def _lock_path(session_id: str) -> Path:
    # Outside `completion.*`, which names the requests.
    return session_file(session_id, "completions.lock")


def ask(session_id: str, request: dict, *, timeout: float) -> dict:
    """Ask `session_id`'s hooks module or extension for the completion `request`,
    and return its reply, or raise `TimeoutError` once `timeout` seconds pass
    without one."""
    path = _path(session_id, uuid.uuid4().hex)
    deadline = time.time() + timeout
    COMPLETION.write(path, {"request": request, "deadline": deadline})
    try:
        while True:
            asked = COMPLETION.read(path)
            if asked is not None and "reply" in asked:
                return asked["reply"]
            if time.time() >= deadline:
                raise TimeoutError(
                    f"the session replied to no completion within {timeout:g} s"
                )
            time.sleep(POLL_S)
    finally:
        with flocked(_lock_path(session_id)):
            COMPLETION.remove(path)


def watch(session_id: str) -> "FileChanges":
    """A subscription that hears each of `session_id`'s requests written, answered
    or removed, holding the session's completion-carrier lease until closed."""
    # Here, so the step that hands a reply over (`replied`) never imports it.
    from leaf.log.file_changes import FileChanges

    class _CompletionWatch(FileChanges):
        def __init__(self, roots, accepts, lease):
            self._lease = lease
            super().__init__(roots, accepts)

        def close(self) -> None:
            try:
                super().close()
            finally:
                if self._lease is not None:
                    release_lease(self._lease)
                    self._lease = None

    pattern = COMPLETION.file(_path(session_id, "*"))
    # Resolved, as notifications name it.
    directory = pattern.parent.resolve()
    lease = take_wait_lease(carrier_path(session_id), supersede=True)
    try:
        return _CompletionWatch(
            {directory: False},
            lambda path: (
                path.parent == directory and fnmatch.fnmatch(path.name, pattern.name)
            ),
            lease,
        )
    except BaseException:
        release_lease(lease)
        raise


def pending(session_id: str) -> list[dict]:
    """`session_id`'s requests still waiting for a reply, each its `id` and
    `request`."""
    now = time.time()
    found = []
    pattern = _path(session_id, "*")
    for path in sorted(COMPLETION.glob(pattern.parent, pattern.name)):
        asked = COMPLETION.read(path)
        if asked is not None and "reply" not in asked and asked["deadline"] > now:
            found.append(
                {"id": path.name.rsplit(".", 1)[1], "request": asked["request"]}
            )
    return found


def listed(session_id: str) -> list[dict]:
    """An instruction to the hooks module or extension for each of `session_id`'s
    requests still waiting (`pending`): the completion to make, whose report
    comes back to `replied`."""
    return [
        complete(
            f"complete:{asked['id']}",
            asked["request"],
            {"kind": "completion", "completion": asked["id"]},
        )
        for asked in pending(session_id)
    ]


def replied(session_id: str, payload: dict) -> None:
    """Write what the completion came to, as the hooks module or extension
    reports it (`hooks.cmd_fork`), as the reply to the request its basis names,
    unless its page server has stopped waiting."""
    path = _path(session_id, payload["basis"]["completion"])
    answered = {
        name: value
        for name, value in payload.items()
        if name in {"text", "model", "failed", "status", "error", "usage", "elapsed_ms"}
    }
    with flocked(_lock_path(session_id)):
        asked = COMPLETION.read(path)
        if asked is not None and "reply" not in asked:
            COMPLETION.write(path, {**asked, "reply": answered})
