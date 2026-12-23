"""Model completions a page server asks of a session's hooks module
(`hooks/claude-code.ts`) or extension (`hooks/pi.ts`), which makes the call on the
session's own model client and credentials.

A page server can't reach the module or extension directly, so a request travels as a
record among the session's files (`COMPLETION`):

1. The page server writes the record and waits for a reply in it (`ask`).
2. The session's pages follower (`hooks.cmd_pages`) hears the record (`watch`) and lists
   it as an instruction (`listed`, `instructions.py`).
3. The module or extension makes the call and reports to `leaf hook --fork`, which
   writes the reply into the record (`replied`).

`ask` polls the record rather than subscribing to it (`file_changes`), since each page
has a server process of its own and a request lasts only as long as the model takes.

A page server that stops waiting removes its record, so a late reply finds none and is
dropped. Both sides hold the session's completions lock, so a late reply can't write the
record back. A record whose page server died goes with the session's other files
(`sessions.end_session`).

A session whose host process isn't running answers nothing, though its claim can stay
active (`ClaudeCodeHarness.owner`), so its requests fail at their deadline.
"""

import fnmatch
import time
import uuid
from pathlib import Path
from typing import TYPE_CHECKING

from leaf.agents.instructions import complete
from leaf.base.leases import follower_path, release_lease, take_wait_lease
from leaf.base.state import Record, described, flocked, object_schema, session_file

if TYPE_CHECKING:
    from leaf.log.file_changes import FileChanges

POLL_S = 0.05
# How much of a request's time limit is kept from the model, for the relay through the
# pages follower, the module or extension, and the step that writes the reply.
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
    """The session's reply to the completion `request`. Raises `TimeoutError` once
    `timeout` seconds pass without one."""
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
    """A subscription that hears each of the session's requests written, answered or
    removed, and holds the session's follower lease until closed."""
    # Imported here, so the step that hands a reply over (`replied`) never loads it.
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
    lease = take_wait_lease(follower_path(session_id), supersede=True)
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
    return [
        complete(
            f"complete:{asked['id']}",
            asked["request"],
            {"kind": "completion", "completion": asked["id"]},
        )
        for asked in pending(session_id)
    ]


def replied(session_id: str, payload: dict) -> None:
    """Take the module's or extension's report of a completion (`hooks.cmd_fork`)."""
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
