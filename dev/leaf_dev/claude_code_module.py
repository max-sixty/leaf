"""Stand-ins for the follower and the hooks module or extension that answer a
session's completions (`hooks/claude-code.ts`, `hooks/pi.ts`), for sessions no module
or extension serves: the suite's sessions (the demo recording runs its own in
`dev/ts/commands/_site/demo.ts`)."""

import json
import subprocess
import threading
import time
from collections.abc import Callable
from contextlib import contextmanager

from leaf_dev.page_io import (
    COMPLETION_SINCE,
    launcher,
    leaf_state_home,
    session_key,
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


def _pending_completions(session: str) -> list[dict]:
    """Read pending `@43` completion requests for `session` from the state home."""
    sessions_dir = leaf_state_home() / "sessions"
    if not sessions_dir.is_dir():
        return []
    prefix = f"{session_key(session)}.completion@{COMPLETION_SINCE}."
    now = time.time()
    instructions: list[dict] = []
    for path in sorted(sessions_dir.glob(f"{prefix}*")):
        try:
            asked = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if (
            not isinstance(asked, dict)
            or asked.get("format") != f"leaf-completion/{COMPLETION_SINCE}"
            or "reply" in asked
            or not isinstance(asked.get("deadline"), int | float)
            or asked["deadline"] <= now
        ):
            continue
        completion_id = path.name.removeprefix(prefix)
        instructions.append(
            {
                "id": f"complete:{completion_id}",
                "do": "complete",
                "request": asked["request"],
                "basis": {"kind": "completion", "completion": completion_id},
            }
        )
    return instructions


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
    with take_session_lane(session):

        def answer() -> None:
            while not done.is_set():
                for instruction in _pending_completions(session):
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
                        else {"text": result, **({"model": model} if model else {})}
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
