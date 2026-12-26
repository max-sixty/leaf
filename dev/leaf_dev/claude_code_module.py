"""Stand-ins for the follower and the hooks module or extension that answer a
session's completions (`hooks/claude-code.ts`, `hooks/pi.ts`), for sessions no module
or extension serves: the suite's sessions (the demo recording runs its own in
`dev/ts/commands/_site/demo.ts`)."""

import threading
from collections.abc import Callable
from contextlib import contextmanager

from leaf.agents import completions
from leaf.base.leases import release_lease, take_lane
from leaf.commands.hooks import cmd_fork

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
    lane = take_lane(session)
    queued = completions.watch(session)

    def answer() -> None:
        while not done.is_set():
            mark = queued.mark()
            for instruction in completions.listed(session):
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
                cmd_fork(
                    {
                        "session_id": session,
                        "done": instruction["id"],
                        "do": instruction["do"],
                        "basis": instruction["basis"],
                        "usage": usage,
                        "elapsed_ms": elapsed_ms,
                        **answered,
                    },
                )
            # A tenth of a second at most, so the context's exit ends the thread.
            queued.wait(mark, 0.1)

    worker = threading.Thread(target=answer, daemon=True)
    worker.start()
    try:
        yield asked
    finally:
        done.set()
        worker.join()
        queued.close()
        release_lease(lane)


@contextmanager
def claude_code_module(session: str, reply: str | dict):
    """Stand in for Leaf's Claude Code hooks module (`hooks/claude-code.ts`), which
    `tests/process/test_interact_claude_code_module.py` holds to the same: run each
    completion Leaf lists for `session` (`completions.listed`) as the text `reply`, or
    the failure it names (`{"failed": …}`), with the model's usage of 300 tokens in and
    12 out, and report it as the module does (`hooks.cmd_fork`), yielding the requests
    it took, each with its `id` and `request`."""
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
    Leaf lists for `session` (`completions.listed`) with `reply` (a text string,
    a report dict, or a zero-arg callable returning either) and report it through
    `hooks.cmd_fork`, yielding the requests taken."""
    with _follower(
        session, reply, usage=_PI_USAGE, elapsed_ms=400, model=model
    ) as asked:
        yield asked
