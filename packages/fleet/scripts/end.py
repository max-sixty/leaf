# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""End the agent session holding a page Fleet lists, for a row's End session request.

Run as `leaf package run fleet end.py PAGE_KEY`, with the `page_key` the request's
detail names. It prints `{"ok", "harness", "session_id"}` with `ended`, saying what it
did and how the conversation comes back, or with `error`, exiting 1.

Each harness's end keeps the conversation. Leaf must also read it as the session's end
(`owner_lives` in `src/leaf/base/harness.py`), or Fleet goes on showing the session as
live:

- **Claude Code**: `claude rm` for a background job, which also deletes a worktree Claude
  Code made for the job. Where it refuses, as it does while that worktree holds unpushed
  work, `claude stop`, which keeps the job and the worktree. Leaf reads a stopped job as
  ended only where its record says so, which it doesn't for a job that had finished its
  work (`claude_code_job_lives` in `src/leaf/base/harnesses/claude_code.py`), so the
  result is then an error. `claude stop` doesn't reach a session in a terminal, so that
  one gets SIGTERM, on which it runs its SessionEnd hooks and exits.
- **Codex**: the chat is archived through the Codex app's own App Server build. Codex
  lets one process write a chat, so archiving fails while the app has the chat loaded,
  which it may for a chat Fleet launched.
- **Antigravity**: the conversation is archived in the Antigravity app, which also stops
  a command it is running. The app doesn't know the conversations of `agy` CLI sessions.
"""

from __future__ import annotations

import json
import os
import signal
import subprocess
import sys
import time
import urllib.error
from pathlib import Path

from launch import (
    CodexAppServer,
    HarnessError,
    antigravity_call,
    antigravity_endpoint,
    claude_agents,
    failure,
    launch_environment,
    leaf_pages,
    own_sessions,
    run,
)

# How many seconds a terminal session has to run its SessionEnd hooks and exit before
# the result says it is still exiting.
EXIT_DEADLINE = 60


def listed_page(page_key: str) -> dict:
    """The page `leaf page list` lists under `page_key`."""
    for page in leaf_pages():
        if page.get("page_key") == page_key:
            return page
    raise HarnessError(f"Leaf lists no page with the key {page_key}")


def process_runs(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


def stop_claude_code(
    session: str, job: str, refused: subprocess.CompletedProcess, env: dict[str, str]
) -> str:
    """Stop the background job `claude rm` `refused` to remove."""
    stopped = run(["claude", "stop", job], env)
    if stopped.returncode:
        raise failure("claude stop", stopped)
    kept = (
        f"Stopped the background job {job}, whose worktree stays as it is;"
        f" `claude attach {job}` reopens its conversation. `claude rm {job}` said:"
        f" {(refused.stderr or refused.stdout).strip()}"
    )
    if any(
        page.get("claim_session") == session and page.get("session_alive")
        for page in leaf_pages()
    ):
        raise HarnessError(
            f"the job's record doesn't say it was stopped, so its row stays in Fleet"
            f" until `claude rm {job}` removes it. {kept}"
        )
    return kept


def end_claude_code(session: str, env: dict[str, str]) -> str:
    entry = next(
        (
            item
            for item in claude_agents(env, "--all")
            if item.get("sessionId") == session
        ),
        None,
    )
    if entry is None:
        raise HarnessError(f"`claude agents` lists no session {session}")
    resume = f"`claude --resume {session}` reopens its conversation"
    if entry.get("kind") == "background":
        removed = run(["claude", "rm", entry["id"]], env)
        if removed.returncode:
            return stop_claude_code(session, entry["id"], removed, env)
        return f"Removed the background job {entry['id']}; {resume}."
    pid = entry.get("pid")
    if not isinstance(pid, int):
        raise HarnessError(f"`claude agents` names no process for session {session}")
    try:
        os.kill(pid, signal.SIGTERM)
    except ProcessLookupError:
        return f"Its process had already exited; {resume}."
    deadline = time.monotonic() + EXIT_DEADLINE
    while process_runs(pid):
        if time.monotonic() > deadline:
            return (
                f"Asked its process to exit, and {EXIT_DEADLINE} s later it still runs its"
                f" exit hooks; its row leaves Fleet once it exits, and {resume}."
            )
        time.sleep(0.2)
    return f"Ended its process; its terminal stays open, and {resume}."


def end_codex(session: str, env: dict[str, str]) -> str:
    server = CodexAppServer(Path.home(), env)
    try:
        server.initialize()
        server.request("thread/archive", {"threadId": session})
    finally:
        server.close()
    return f"Archived the chat; `codex unarchive {session}` brings it back."


def end_antigravity(session: str) -> str:
    endpoint = antigravity_endpoint()
    payload = {"conversationId": session, "annotations": {"archived": True}}
    try:
        antigravity_call(endpoint, "UpdateConversation", payload)
    except urllib.error.HTTPError as error:
        answer = error.read().decode(errors="replace") or str(error)
        raise HarnessError(
            f"Antigravity's UpdateConversation failed: {answer}"
        ) from error
    except (urllib.error.URLError, OSError, ValueError) as error:
        raise HarnessError(
            f"Antigravity's UpdateConversation failed: {error}"
        ) from error
    return "Archived the conversation, which the Antigravity app keeps among its archived ones."


def end_session(page: dict) -> str:
    harness, session = page.get("harness"), page.get("claim_session")
    if not session or not page.get("session_alive"):
        return "Nothing to end: no live session holds the page."
    if session in own_sessions():
        raise HarnessError(
            "this is the session running end.py, which holds Fleet; ending it would "
            "leave Fleet with no agent"
        )
    env = launch_environment(dict(os.environ))
    if harness == "claude-code":
        return end_claude_code(session, env)
    if harness == "codex":
        return end_codex(session, env)
    if harness == "antigravity":
        return end_antigravity(session)
    raise HarnessError(f"Fleet can't end a session of {harness}")


def main() -> int:
    page: dict = {}
    try:
        if len(sys.argv) != 2:
            raise HarnessError("pass the page's `page_key` as the one argument")
        page = listed_page(sys.argv[1])
        result = {"ok": True, "ended": end_session(page)}
    except HarnessError as error:
        result = {"ok": False, "error": str(error)}
    held = {"harness": page.get("harness"), "session_id": page.get("claim_session")}
    print(json.dumps({"ok": result["ok"], **held, **result}))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
