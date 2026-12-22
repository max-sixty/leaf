"""Codex harness implementation and Codex home / session-index helpers."""

from __future__ import annotations

import html
import json
import os
import re
from datetime import datetime
from glob import escape
from pathlib import Path

from leaf.base.codex_transcript import sync_transcript_turn
from leaf.base.harnesses.base import EnvironmentHarness, lines_holding
from leaf.base.leases import adapter_is_live
from leaf.base.machine import ancestry, process_argv
from leaf.base.page_memory import Slot
from leaf.base.refusals import Refused
from leaf.base.sessions import session_record, session_runtime, turn_open

# One phrase, because the two remedies below name the same recovery: a `leaf
# wait` already running in the task's shell tool, which the model reads by
# writing to that session rather than by starting a second watcher.
_POLL_UNIFIED_EXEC = (
    "the existing shell session running `leaf wait`, alone or after "
    "`leaf delivery ack`, with `write_stdin`"
)


class CodexHarness(EnvironmentHarness):
    """Codex: one detached adapter carries every page the task holds, over
    `codex queue`.

    LEAF_SESSION_ID outranks CODEX_THREAD_ID because a worker Codex launches
    with an id of its own means that id, and the thread it happens to run under
    is not it."""

    name = "codex"
    default_agent = "Codex"
    session_variables = ("LEAF_SESSION_ID", "CODEX_THREAD_ID")
    identity_variables = session_variables
    delivery_ack = "transcript"
    adapter = True
    # Codex 0.160.0 spills hook context above 2,500 approximate tokens, counted as
    # ceil(UTF-8 bytes / 4), Stop continuations included, and the preview it
    # shows instead is incomplete JSON.
    # https://github.com/openai/codex/blob/rust-v0.160.0/codex-rs/hooks/src/output_spill.rs
    # https://github.com/openai/codex/blob/rust-v0.160.0/codex-rs/utils/string/src/truncate.rs
    hook_context_bytes = 10_000
    inference = "app-server"

    @classmethod
    def process_pid(cls) -> int | None:
        """The nearest ancestor running the `codex` program (`owner`)."""
        return next((pid for pid, program in ancestry() if program == "codex"), None)

    @classmethod
    def transcript_path(cls, session: str) -> Path | None:
        record = session_record(session)
        if record and isinstance(recorded := record.get("transcript_path"), str):
            path = Path(recorded)
            if path.is_file():
                return path
        return _native_transcript(session) or _native_transcript(session, archived=True)

    def session_name(self) -> str | None:
        """The thread's name in Codex's session index (`codex_thread_names`)."""
        return codex_thread_names().get(self.session)

    def live_turn(self) -> dict | None:
        """A dialog Codex's terminal holds open on the turn, an approval or a question,
        as the task's adapter last heard from Codex (`codex_dialog.py`), which hears a
        change within about a second; None while there is none, and where Codex or the
        adapter says nothing. A tool that finishes beside an open dialog renews the
        turn, so the later of the two dates it."""
        runtime, record = session_runtime(self.session), session_record(self.session)
        if (
            not (dialog := (runtime or {}).get("dialog"))
            or not turn_open(record)
            or not adapter_is_live(self.session)
        ):
            return None
        since = max(dialog, record["turn_opened"], key=datetime.fromisoformat)
        return {"state": "terminal", "since": since}

    def owner(self) -> dict:
        """A terminal's session lives with its nearest Codex ancestor, not the shell
        running a tool command, which can exit before the session does. That is the
        terminal's own process, or the daemon that terminals share, which reports
        each session's end through SessionEnd.

        Desktop chats share an App Server process and its writer locks, so neither
        identifies one chat's owner. Its validated native transcript survives
        idle instance unloading. Archive moves that file and delete removes it.
        A claim can discover the live transcript before the first Leaf hook runs."""
        if (pid := self.process_pid()) is not None:
            argv = process_argv(pid) or []
            # The daemon listens at `unix://`. So does the server the desktop app starts
            # over SSH, so such a chat's page stops once the chat has been idle for a
            # minute, and its next message brings the page back.
            if "app-server" in argv and "unix://" not in argv:
                record = session_record(self.session)
                if not chat_exists(record) and (
                    source := _native_transcript(self.session)
                ):
                    record = sync_transcript_turn(self.session, source)
                if not chat_exists(record):
                    raise Refused(
                        "Leaf cannot establish this desktop Codex chat's owner: "
                        "its validated native transcript is unavailable. Run a new "
                        "prompt with Leaf's Codex hooks enabled, then retry."
                    )
                return {"chat": True}
            return {"pid": pid}
        # Nothing to fall back to: any pid guessed here is a claim that expires
        # on its own, and the states that follow from one are silent.
        # LEAF_SESSION_ID with no codex above it is a hand-built environment, so
        # say what was walked.
        chain = " → ".join(program for _, program in ancestry())
        raise Refused(
            "LEAF_SESSION_ID names a Codex session but no codex process runs "
            f"above this one ({chain}); leaf takes the session's owner from it"
        )

    def entered_context(self, payload: dict, marker: str) -> list[str]:
        path = payload.get("transcript_path")
        return codex_entered(Path(path), marker) if path else []

    def watcher_live(self, *, listening: bool) -> bool:
        """The detached adapter holds both the wait lease and its own adapter
        lease."""
        return listening and adapter_is_live(self.session)

    def input_unpicked(self, page_dir: Path, *, listening: bool) -> str:
        if listening:
            return f"Poll {_POLL_UNIFIED_EXEC}."
        return (
            f"Start `leaf page claim {page_dir}` so later updates reach this "
            "task in new turns."
        )

    @classmethod
    def hook_context(cls, event: str, message: str) -> dict:
        """Codex's Stop output schema (0.156) has no `hookSpecificOutput`, so its
        Stop hook keeps the turn going the one way it has: a block."""
        if event == "Stop":
            return {"decision": "block", "reason": message}
        return super().hook_context(event, message)

    def reconcile_turn(self, payload: dict, expected: dict | None) -> dict | None:
        """Codex's native transcript also records turns resumed without input,
        which run no prompt hook (`codex_transcript.sync_transcript_turn`)."""
        return sync_transcript_turn(self.session, payload.get("transcript_path"))

    @classmethod
    def run_ack(cls, command: str) -> str:
        """A Codex task's own wait lives in unified exec, the session its loop
        polls."""
        return f"run `{command}` in unified exec and poll it with `write_stdin`"

    def nothing_listening(self, page_dir: Path, *, listening: bool) -> str:
        if listening:
            return (
                "the Codex page is still live. Keep this turn active and poll "
                f"{_POLL_UNIFIED_EXEC}."
            )
        return (
            f"no delivery adapter. Start `leaf page claim {page_dir}` so this "
            "turn can finish and later updates start new turns; or run `leaf "
            "page close <page>` if the page is done."
        )


def chat_exists(record: dict | None) -> bool:
    """Whether the validated native chat source still exists.

    The canonical session record owns the source path; `owner` stores only the
    kind of owner. Codex preserves that source across instance unloads, moves it
    on archive and removes it on delete. Missing source evidence owns nothing.
    """
    source = record.get("transcript_path") if record else None
    return source is not None and Path(source).is_file()


# A Stop hook's reason, as Codex hands it to the model.
HOOK_PROMPT = re.compile(r"<hook_prompt\b[^>]*>(.*?)</hook_prompt>", re.DOTALL)


def codex_entered(transcript: Path, marker: str) -> list[str]:
    """The contexts Leaf handed a Codex task that its transcript shows entered the
    model's context, of the records holding `marker`. Codex records a prompt or tool
    hook's context as a message once it joins the conversation, a Stop hook's reason as a
    message holding a `hook_prompt` element, XML-escaped (measured at 0.177.4), and the
    delivery a turn starts with as a completed `leaf_delivery` tool output
    (`codex.app_server_turn_start_params`; `notes/codex-integration.md`, "Delivery
    without user messages", holds one and how to capture another)."""
    entered = []
    for line in lines_holding(transcript, marker):
        try:
            payload = json.loads(line)["payload"]
            if payload["type"] == "message":
                texts = [part.get("text") or "" for part in payload["content"]]
            elif payload["type"] == "item_completed" and (
                payload["item"].get("name") == "leaf_delivery"
            ):
                texts = [payload["item"]["output"]]
            else:
                continue
        except (ValueError, KeyError, TypeError, AttributeError):
            # A line still being written, or a record of a shape this Leaf doesn't know.
            continue
        entered += [
            HOOK_PROMPT.sub(lambda prompt: html.unescape(prompt[1]), text)
            for text in texts
        ]
    return entered


def codex_home() -> Path:
    """The directory Codex keeps this user's configuration, history and sockets in."""
    return Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")


def _native_transcript(session: str, *, archived: bool = False) -> Path | None:
    """Find the newest native rollout for the exact chat in one of Codex's stores."""
    directory = "archived_sessions" if archived else "sessions/*/*/*"
    return max(
        codex_home().glob(f"{directory}/rollout*-{escape(session)}.jsonl"),
        default=None,
    )


def codex_thread_names() -> dict[str, str]:
    """Each thread's latest name in Codex's session index,
    `$CODEX_HOME/session_index.jsonl`, by thread id.

    Codex appends a line `{"id", "thread_name", "updated_at"}` each time it names
    or renames a thread, so the last line for an id holds its current name. The
    index is the machine's and every state read of a Codex page asks it, so the
    process keeps the last reading until the file's stamp moves."""
    index = codex_home() / "session_index.jsonl"
    try:
        stat = index.stat()
    except OSError:
        return {}
    return _codex_names.get(
        (index, stat.st_mtime_ns, stat.st_size), lambda: _read_thread_names(index)
    )


# The machine's Codex thread names, keyed by the index's path and stamp.
_codex_names = Slot()


def _read_thread_names(index: Path) -> dict[str, str]:
    """The index's names, later lines replacing earlier ones; a line caught
    mid-append, or one of another shape, is passed over."""
    names = {}
    try:
        lines = index.read_text(encoding="utf-8").splitlines()
    except OSError:
        return names
    for line in lines:
        try:
            entry = json.loads(line)
        except ValueError:
            continue
        if (
            isinstance(entry, dict)
            and isinstance(entry.get("id"), str)
            and isinstance(name := entry.get("thread_name"), str)
            and name
        ):
            names[entry["id"]] = name
    return names
