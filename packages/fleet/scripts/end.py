# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""End the agent session holding a page Fleet lists, for an end request from a row's
End session.

Run as `leaf package run fleet end.py PAGE_KEY`, with the `page_key` the request's
detail names. It finds the session holding that page in `leaf page list` and ends it
the way its harness ends one, which keeps the session's conversation. It prints one
JSON result on stdout, `{"ok", "harness", "session_id"}` and either `ended`, saying
what it did and how the conversation comes back, or `error`, exiting 1. It refuses to
end the session running it, which would leave Fleet with no agent.

Each harness's end is the one Leaf reads as that session ending (`harness.owner_lives`
in Leaf), so the page's row leaves Fleet, or stays as not on the page where the page
is persistent:

- **Claude Code**: a background job, as `claude agents` lists it, is removed with
  `claude rm`, which stops it, takes it off the list and deletes a worktree Claude Code
  made for it, refusing where that holds unpushed work. A session in a terminal, which
  `claude stop` doesn't reach, gets SIGTERM: it runs its SessionEnd hooks, prints how to
  resume it and exits, leaving its terminal open (measured at Claude Code 2.1.353).
  `claude --resume` reopens either.
- **Codex**: the chat is archived through the App Server of the Codex app's own build
  (`thread/archive`), which moves its history to `archived_sessions`, and
  `codex unarchive` brings it back. Codex lets one process write a chat, so it refuses
  while another holds it, as the Codex app holds a chat it has loaded, such as one
  Fleet launched, and says so in its error (measured at the Codex app 26.1215).
- **Antigravity**: the conversation is archived in the Antigravity app
  (`UpdateConversation`), which also stops a command it runs (measured at Antigravity
  2.42.0). The app answers that it has no conversation of an `agy` CLI session.
"""

from __future__ import annotations

import json
import os
import signal
import sys
import time
import urllib.error
from pathlib import Path

from launch import (
    CodexAppServer,
    HarnessError,
    antigravity_call,
    antigravity_endpoint,
    failure,
    launch_environment,
    run,
)

# Where each harness names the session a command runs in.
OWN_SESSION = (
    "LEAF_SESSION_ID",
    "CLAUDE_CODE_SESSION_ID",
    "CODEX_THREAD_ID",
    "ANTIGRAVITY_CONVERSATION_ID",
)
# How long to wait for a terminal session to run its SessionEnd hooks and exit before
# reporting that it is still exiting.
EXIT_DEADLINE = 60


def listed_page(page_key: str) -> dict:
    """The page `leaf page list` lists under `page_key`."""
    listed = run([os.environ["LEAF_BIN"], "page", "list"], dict(os.environ))
    if listed.returncode:
        raise failure("leaf page list", listed)
    for page in json.loads(listed.stdout)["pages"]:
        if page.get("page_key") == page_key:
            return page
    raise HarnessError(f"Leaf lists no page with the key {page_key}")


def process_runs(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


def end_claude_code(session: str, env: dict[str, str]) -> str:
    listed = run(["claude", "agents", "--json", "--all"], env)
    if listed.returncode:
        raise failure("claude agents", listed)
    entry = next(
        (
            item
            for item in json.loads(listed.stdout)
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
            raise failure("claude rm", removed)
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
    if session in {os.environ.get(name) for name in OWN_SESSION}:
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
