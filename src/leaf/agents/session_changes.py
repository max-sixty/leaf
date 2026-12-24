"""The worktrees and branches a session's agent says are its own (`CHANGES`), which
`leaf session set` replaces whole and `leaf session list` prints for a package's script.
Git can't say which session a worktree or a branch belongs to. A session without a
record has said nothing, which differs from one whose record is empty."""

import subprocess
from pathlib import Path

from leaf.agents.agent_queue import queue_locked
from leaf.base.claims import held_claims
from leaf.base.harness import session_harness
from leaf.base.refusals import Refused
from leaf.base.sessions import ensure_session, session_lock_path
from leaf.base.state import (
    STRING,
    Record,
    described,
    flocked,
    object_schema,
    session_file,
    sessions_home,
)

CHANGES = Record(
    "session-changes",
    described(
        "The worktrees and branches a session's agent says are its own, in the state "
        "home's `sessions/<digest>.changes` (`state.session_file`).",
        object_schema(
            {
                "session": described("The harness's session id.", STRING),
                "worktrees": described(
                    "Each worktree's root.", {"type": "array", "items": STRING}
                ),
                "branches": {
                    "type": "array",
                    "items": object_schema(
                        {
                            "repository": described(
                                "The Git directory its worktrees share, which stands "
                                "when one of them goes.",
                                STRING,
                            ),
                            "branch": described("Its name on `origin`.", STRING),
                        }
                    ),
                },
                "seen": described(
                    "The worktree `leaf session set` ran in, or the last one "
                    "`note_move` named since.",
                    {"type": ["string", "null"]},
                ),
            }
        ),
    ),
    since=1,
)
SUFFIX = "changes"


def worktree_root(directory: Path) -> str | None:
    """The root of the Git worktree holding `directory`, or None outside one."""
    at = directory.resolve()
    return next((str(p) for p in (at, *at.parents) if (p / ".git").exists()), None)


def cmd_set(worktrees: tuple[Path, ...], branches: tuple[str, ...]) -> dict:
    harness = session_harness()
    if harness is None:
        raise Refused("only an agent session has worktrees and branches to name")
    roots = {path: worktree_root(path) for path in worktrees}
    if stray := next((path for path, root in roots.items() if root is None), None):
        raise Refused(f"{stray} isn't in a Git worktree")
    named = []
    if branches:
        shared = subprocess.run(
            ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
            capture_output=True,
            text=True,
            check=False,
        )
        if shared.returncode:
            raise Refused(f"--branch needs a Git repository: {shared.stderr.strip()}")
        repository = shared.stdout.strip()
        named = [
            {"repository": repository, "branch": branch}
            for branch in dict.fromkeys(branches)
        ]
    record = {
        "session": harness.session,
        "worktrees": list(dict.fromkeys(roots.values())),
        "branches": named,
    }
    if not held_claims(harness.session):
        # `service.retire_dead_sessions` removes the files of a session that holds no
        # page by its lifecycle's owner, since Claude Code runs no end hook for one.
        ensure_session(harness.session, harness.owner())
    with flocked(session_lock_path(harness.session)):
        CHANGES.write(
            session_file(harness.session, SUFFIX),
            {**record, "seen": worktree_root(Path.cwd())},
        )
    return record


def cmd_list() -> dict:
    records = map(CHANGES.read, CHANGES.glob(sessions_home(), f"*.{SUFFIX}"))
    return {
        "sessions": [
            {key: record[key] for key in ("session", "worktrees", "branches")}
            for record in records
            if record
        ]
    }


def note_move(session_id: str, cwd: str) -> None:
    """Tell a session that has named its worktrees, once for each move, that `cwd` is in
    another one."""
    with flocked(session_lock_path(session_id)):
        record = CHANGES.read(session_file(session_id, SUFFIX))
        at = worktree_root(Path(cwd)) if record else None
        if not record or at in (None, record["seen"], *record["worktrees"]):
            return
        CHANGES.write(session_file(session_id, SUFFIX), {**record, "seen": at})
        line = (
            f"Leaf: {at} isn't among the worktrees you named as yours. If your work is "
            "there, run `leaf session set` again with the whole list."
        )
        queue_locked(session_id, [line])
