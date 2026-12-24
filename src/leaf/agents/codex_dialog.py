"""Whether a Codex task's turn waits on its user in the terminal, for an approval or an
answer, as Codex itself says.

Codex's terminals share one App Server on a machine, its daemon, on a socket only this
user can open. It holds each terminal's thread and says what the thread's turn waits on
(`thread/read`), from the moment a dialog opens until the user answers it or the turn
ends. The task's adapter asks it each pass while a turn runs, over one connection, and
keeps the answer in the session's runtime record (`sessions.note_dialog`), where
`CodexHarness.live_turn` reads it.

A chat the desktop app holds runs on a server no other process can reach
(`notes/codex-integration.md`), and `codex --no-daemon` runs one of its own. Neither says
anything here, so their pages show only what the turn's hooks and transcript do.

Codex's `PermissionRequest` hook can't stand in for this. It runs before Codex settles
who answers, which may be its own automatic reviewer, and no hook runs as the user
answers, so a page would send the user to a terminal that asks nothing. It would also be
one more hook for the user to trust.
"""

from __future__ import annotations

import itertools

from leaf.base.harnesses.codex import codex_home

# What a thread's status names while its turn waits on the user.
WAITS_ON_USER = frozenset({"waitingOnApproval", "waitingOnUserInput"})

# How long Codex may stay silent before the adapter goes on without its answer, which
# takes milliseconds. The adapter delivers the user's comments between its questions.
SILENCE_S = 5


class CodexDialog:
    """One adapter's connection to the shared server, opened when first asked and again
    after it fails, as when Codex updates the server. The adapter closes it between
    turns, when nothing would read what the server tells every client."""

    def __init__(self, thread: str) -> None:
        self.thread = thread
        self.socket = None
        self.ids = itertools.count()

    def shown(self) -> bool:
        """Whether the thread's turn waits on the user now. A server that isn't running,
        doesn't know the thread or doesn't answer says no."""
        # Codex keeps a link here to a socket whose own path is short enough to open.
        endpoint = codex_home() / "app-server-control" / "app-server-control.sock"
        if self.socket is None and not endpoint.exists():
            return False
        from leaf.agents.app_server import (
            app_server_connect,
            app_server_handshake,
            app_server_request,
        )

        try:
            if self.socket is None:
                self.socket = app_server_connect(
                    f"unix://{endpoint.resolve()}", open_timeout=SILENCE_S
                )
                app_server_handshake(
                    self.socket, next(self.ids), "leaf", "Leaf", silence=SILENCE_S
                )
            read = app_server_request(
                self.socket,
                "thread/read",
                next(self.ids),
                {"threadId": self.thread},
                silence=SILENCE_S,
            )
            status = read["thread"]["status"]
            return not WAITS_ON_USER.isdisjoint(status.get("activeFlags", ()))
        # Codex calls this server experimental, so its answer may change shape. No
        # answer may end the adapter, which would strand the user's comments.
        except Exception:
            self.close()
            return False

    def close(self) -> None:
        if self.socket is not None:
            self.socket.close()
            self.socket = None
