"""Stand-ins for the follower and the hooks module or extension that answer a
session's completions (`hooks/claude-code.ts`, `hooks/pi.ts`), for sessions no module
or extension serves: the suite's sessions, and the demo recording's own."""

import json
import os
import subprocess
import threading
from collections.abc import Callable
from contextlib import contextmanager
from pathlib import Path

from leaf_dev.page_io import (
    launcher,
    leaf_state_home,
    list_completions,
    take_session_lane,
)

_CLAUDE_CODE_USAGE = {
    "input_tokens": 300,
    "output_tokens": 12,
    "cache_read_input_tokens": 0,
    "cache_creation_input_tokens": 0,
}
_PI_USAGE = {
    "input": 90,
    "output": 8,
    "cacheRead": 10,
    "cacheWrite": 0,
    "cost": {"total": 0.00048},
}


def _completion_snapshot(sessions_dir: Path) -> tuple[tuple[str, int, int], ...]:
    """Cheap directory snapshot of any `.completion*` files to avoid idle bridge spawns."""
    if not sessions_dir.is_dir():
        return ()
    entries: list[tuple[str, int, int]] = []
    for entry in os.scandir(sessions_dir):
        if ".completion" not in entry.name:
            continue
        try:
            st = entry.stat()
        except OSError:
            continue
        entries.append((entry.name, st.st_mtime_ns, st.st_size))
    entries.sort()
    return tuple(entries)


def _report_fork(payload: dict) -> None:
    """Report a completion reply to `bin/leaf hook --harness claude-code --fork`."""
    subprocess.run(
        [str(launcher()), "hook", "--harness", "claude-code", "--fork"],
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        check=True,
    )


@contextmanager
def _follower(
    session: str,
    reply: str | dict | Callable[[], str | dict],
    *,
    usage: dict,
    elapsed_ms: int,
    model: str | None = None,
):
    asked = []
    done = threading.Event()
    sessions_dir = leaf_state_home() / "sessions"
    with take_session_lane(session):

        def answer() -> None:
            last_snapshot: tuple[tuple[str, int, int], ...] = ()
            while not done.is_set():
                snapshot = _completion_snapshot(sessions_dir)
                if not snapshot:
                    last_snapshot = ()
                elif snapshot != last_snapshot:
                    last_snapshot = snapshot
                    for instruction in list_completions(session):
                        asked.append(
                            {
                                "id": instruction["basis"]["completion"],
                                "request": instruction["request"],
                            }
                        )
                        result = reply() if callable(reply) else reply
                        answered = (
                            result
                            if isinstance(result, dict)
                            else {
                                "text": result,
                                **({"model": model} if model else {}),
                            }
                        )
                        _report_fork(
                            {
                                "session_id": session,
                                "done": instruction["id"],
                                "do": instruction["do"],
                                "basis": instruction["basis"],
                                "usage": usage,
                                "elapsed_ms": elapsed_ms,
                                **answered,
                            }
                        )
                done.wait(0.05)

        worker = threading.Thread(target=answer, daemon=True)
        worker.start()
        try:
            yield asked
        finally:
            done.set()
            worker.join()


@contextmanager
def claude_code_module(session: str, reply: str | dict):
    """Stand in for Leaf's Claude Code hooks module (`hooks/claude-code.ts`), which
    `server/agents/claude-code-module.test.ts` holds to the same: run each
    completion Leaf lists for `session` as the text `reply`, or the failure it names
    (`{"failed": …}`), with the model's usage of 300 tokens in and 12 out, and report
    it via `leaf hook --fork`, yielding the requests it took, each with its `id` and
    `request`."""
    with _follower(session, reply, usage=_CLAUDE_CODE_USAGE, elapsed_ms=900) as asked:
        yield asked


@contextmanager
def pi_extension(
    session: str,
    reply: str | dict | Callable[[], str | dict],
    *,
    model: str = "openai-codex/gpt-6.1-sol",
):
    """Stand in for Leaf's Pi extension (`hooks/pi.ts`), which
    `tests/process/test_interact_pi.py` holds to the same: answer each completion
    Leaf lists for `session` with `reply` (a text string, a report dict, or a
    zero-arg callable returning either) and report it via `leaf hook --fork`,
    yielding the requests taken."""
    with _follower(
        session, reply, usage=_PI_USAGE, elapsed_ms=400, model=model
    ) as asked:
        yield asked
