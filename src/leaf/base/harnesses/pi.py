"""Pi (<https://pi.dev>) harness implementation."""

from __future__ import annotations

import os
from pathlib import Path

from leaf.base.harnesses.base import EnvironmentHarness
from leaf.base.machine import pid_alive
from leaf.base.refusals import Refused


class PiHarness(EnvironmentHarness):
    """Pi (<https://pi.dev>): Leaf's extension (`hooks/pi.ts`) runs inside the Pi
    process and runs the watch and the hooks, the way Claude Code does. A highly
    experimental trial.

    Pi states the session in every shell-tool command as PI_SESSION_ID, and
    states no process. The extension exports its own, Pi's, as LEAF_PI_PID,
    since an extension's `process.env` reaches the shell tool's commands
    (measured at Pi 1.0.2); the process walk would find a `node` whose
    command line Pi has overwritten with its title.

    The extension calls the prompt hook as a user's prompt starts a run, the
    Stop hook as a run is about to settle (`agent_before_settle`, whose
    `continue` keeps it going). As the session starts and as each run settles
    it starts the watch (`leaf hook --harness pi --watch`), with the Interrupt
    payload, which closes the turn, after a run that settles without going on
    from there, which is what an Escape does. When the watch wakes an idle
    session, it sends a notification that starts a run, and the prompt hook
    completes that run's accepted message before its first model request. When
    it wakes during a run, the run's next turn end calls the prompt hook and
    adds its context to the session. While the session holds a page, the
    extension also runs Leaf's pages follower (`--if-claimed --pages`) to
    carry stateless model completions on the session's active model
    (`completions`)."""

    name = "pi"
    command = "pi"
    default_agent = "Pi"
    session_variables = ("PI_SESSION_ID",)
    identity_variables = (*session_variables, "LEAF_PI_PID")
    delivery_ack = "on_return"
    # The extension adds a hook's whole context to the session as text, at any
    # size, so `hook_context_bytes` stays None.
    inference = "pi-completion"

    @classmethod
    def process_pid(cls) -> int | None:
        return int(pid) if (pid := os.environ.get("LEAF_PI_PID")) else None

    @classmethod
    def transcript_path(cls, session: str) -> Path | None:
        sessions = (
            Path(os.environ.get("PI_CODING_AGENT_DIR") or Path.home() / ".pi" / "agent")
            / "sessions"
        )
        for pattern in (f"*/*{session}.jsonl", f"*{session}.jsonl"):
            found = sorted(sessions.glob(pattern))
            if found:
                return found[-1]
        return None

    def owner(self) -> dict:
        if (pid := self.process_pid()) is None:
            raise Refused(
                "PI_SESSION_ID names a Pi session but LEAF_PI_PID is unset: Leaf's "
                "Pi extension (hooks/pi.ts) is not loaded in it"
            )
        return {"pid": pid}

    def watches_between_turns(self) -> bool:
        """The extension starts the watch only in a Pi that can start a run, the
        TUI or RPC mode, and says so as LEAF_PI_WATCH. Under `--print` the
        session ends with its run, so the Stop hook hands input that arrives as
        the run ends into it."""
        return os.environ.get("LEAF_PI_WATCH") == "1"

    def process_runs(self) -> bool:
        return pid_alive(int(os.environ["LEAF_PI_PID"]))

    def input_unpicked(self, page_dir: Path, *, listening: bool) -> str:
        return "Leaf's Pi extension puts them in your context at your next turn."
