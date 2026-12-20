# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""The agent sessions running on this machine, as each harness lists them, for the
group of Fleet's sidebar that shows the sessions holding no page Fleet lists, and the
message Fleet's agent sends one of them.

Run through `leaf package run fleet sessions.py COMMAND`:

- `list` prints the running sessions as JSON, `{"sessions": [...]}`, each
  `{"harness", "session", "name", "cwd", "pages"}`: the session's harness and its id
  there, its name and working directory as the harness gives them, and the `page_key`
  of each page `leaf page list` says it holds.
- `watch PAGE` writes that list, less the session holding PAGE, as PAGE's
  `fleet-sessions` data, which `<lf-fleet sessions="fleet-sessions">` draws. It reads
  the list every `POLL` seconds and writes it when it changes, until a later
  `watch PAGE` takes over, and exits with the error where a harness or Leaf fails.
- `send HARNESS SESSION` sends the message on standard input into a running session,
  as its harness takes a message from outside it, and prints one JSON result,
  `{"ok", "harness", "session_id"}` and either `sent`, saying how, or `error`,
  exiting 1.

Each harness says which of its sessions run, so the list stands apart from Fleet's own,
which shows a session only through a page its Leaf can read: a Leaf reads only the
records of its own shape, so a session on another Leaf, as one keeps the Leaf it
started with, holds no page Fleet can show. `<lf-fleet>` shows each session none of
whose `pages` it lists, so a session no Leaf can show stands beside those that never
opened a page. A harness that isn't on the machine, or whose app isn't running, runs
no sessions:

- **Claude Code**: `claude agents --json`, its interactive and background sessions.
  A message goes into a session's messaging socket, as Leaf's own nudges do, which a
  session takes as its next prompt where the user's settings accept messages from
  other processes (`crossSessionInbound`); Claude Code doesn't tell the sender. A
  background job whose worker has retired has no socket, and
  `claude --bg --resume` wakes it with the message.
- **Codex**: the chats the Codex app keeps unarchived (`thread/list` on its App Server),
  whose terminal sessions included. `codex queue` hands a chat the message, which runs
  once its current turn ends, in the user's name.
- **Antigravity**: the Antigravity app's unarchived conversations
  (`ConversationService/ListConversations`), each in its environment's folder, or else
  its project's. `agy agentapi send-message` puts the message into one as a message
  from another agent.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import socket
import sys
import time
import urllib.error
from pathlib import Path

import launch
from launch import (
    CodexAppServer,
    HarnessError,
    antigravity_call,
    antigravity_endpoint,
    antigravity_folders,
    claude_agents,
    failure,
    launch_environment,
    run,
)

# How often `watch` reads the sessions again. A reading costs about two seconds of
# processor time, most of it `leaf page list`'s.
POLL = 60
# A Codex chat without a name is listed by the first line of its first message.
NAME_LIMIT = 120


def claude_code_config() -> Path:
    return Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude")


def claude_code_sessions(env: dict[str, str]) -> list[dict]:
    if not shutil.which("claude", path=env.get("PATH")):
        return []
    return [
        {
            "harness": "claude-code",
            "session": entry["sessionId"],
            "name": entry.get("name") or "",
            "cwd": entry.get("cwd"),
        }
        for entry in claude_agents(env)
        if entry.get("sessionId")
    ]


def codex_sessions(env: dict[str, str]) -> list[dict]:
    if not launch.CODEX_BINARY.is_file():
        return []
    server = CodexAppServer(Path.home(), env)
    chats: list[dict] = []
    try:
        server.initialize()
        cursor = None
        while True:
            page = server.request(
                "thread/list", {"cursor": cursor, "useStateDbOnly": True}
            )
            chats += page["data"]
            cursor = page.get("nextCursor")
            if not cursor:
                break
    finally:
        server.close()
    return [
        {
            "harness": "codex",
            "session": chat["id"],
            "name": chat.get("name")
            or (chat.get("preview") or "").strip().split("\n")[0][:NAME_LIMIT],
            "cwd": chat.get("cwd"),
        }
        for chat in chats
    ]


def antigravity_sessions() -> list[dict]:
    try:
        endpoint = antigravity_endpoint()
    except HarnessError:
        return []
    conversations: list[dict] = []
    token = None
    try:
        while True:
            page = antigravity_call(
                endpoint,
                "ListConversations",
                {"pageSize": 100, **({"pageToken": token} if token else {})},
            )
            conversations += page.get("conversations") or []
            token = page.get("nextPageToken")
            if not token:
                break
    except (urllib.error.URLError, OSError, ValueError) as error:
        raise HarnessError(
            f"Antigravity's ListConversations failed: {error}"
        ) from error
    projects, environments = antigravity_folders()
    sessions = []
    for conversation in conversations:
        metadata = conversation.get("metadata") or {}
        folder = environments.get(metadata.get("environmentId", "")) or projects.get(
            metadata.get("projectId", "")
        )
        sessions.append(
            {
                "harness": "antigravity",
                "session": conversation["id"],
                "name": (conversation.get("annotations") or {}).get("title") or "",
                "cwd": str(folder) if folder else None,
            }
        )
    return sessions


def leaf_pages() -> list[dict]:
    listed = run([os.environ["LEAF_BIN"], "page", "list"], dict(os.environ))
    if listed.returncode:
        raise failure("leaf page list", listed)
    return json.loads(listed.stdout)["pages"]


def running_sessions(page: Path | None = None) -> list[dict]:
    """Every running session with the pages it holds, in the harnesses' order and then
    by name, less the session holding `page`, Fleet's own agent, where given."""
    env = launch_environment(dict(os.environ))
    held: dict[str, list[str]] = {}
    fleet = None
    for entry in leaf_pages():
        if entry.get("claim_session"):
            held.setdefault(entry["claim_session"], []).append(entry["page_key"])
        if page is not None and Path(entry["page"]).resolve() == page:
            fleet = entry.get("claim_session")
    sessions = [
        {**session, "pages": sorted(held.get(session["session"], []))}
        for session in [
            *claude_code_sessions(env),
            *codex_sessions(env),
            *antigravity_sessions(),
        ]
        if session["session"] != fleet
    ]
    return sorted(
        sessions,
        key=lambda s: (s["harness"], s["name"].lower(), s["session"]),
    )


def watcher_file(page: Path) -> Path:
    """Where `watch PAGE` notes the process that keeps PAGE's list, in the state home."""
    home = os.environ.get("XDG_STATE_HOME") or str(Path.home() / ".local" / "state")
    name = hashlib.sha256(str(page).encode()).hexdigest()[:16]
    return Path(home) / "leaf" / "fleet-sessions" / f"{name}.pid"


def cmd_watch(page: Path) -> int:
    # A later watcher, such as one an agent starts after taking the page over, takes
    # over from this one, which may run an older copy of this script.
    mine = watcher_file(page)
    mine.parent.mkdir(parents=True, exist_ok=True)
    mine.write_text(str(os.getpid()), encoding="utf-8")
    written = None
    while mine.read_text(encoding="utf-8") == str(os.getpid()):
        try:
            value = {"sessions": running_sessions(page)}
        except HarnessError as error:
            print(f"Couldn't list the sessions: {error}", file=sys.stderr)
            return 1
        if value != written:
            stored = run(
                [
                    os.environ["LEAF_BIN"],
                    *("data", "set", str(page), "fleet-sessions"),
                    *("--contract", "fleet-sessions", "--text", json.dumps(value)),
                ],
                dict(os.environ),
            )
            if stored.returncode:
                print(failure("leaf data set", stored), file=sys.stderr)
                return 1
            written = value
        time.sleep(POLL)
    print("A later `sessions.py watch` keeps this page's list now.")
    return 0


def send_claude_code(session: str, text: str, env: dict[str, str]) -> str:
    entry = next(
        (item for item in claude_agents(env) if item.get("sessionId") == session),
        None,
    )
    if entry is None:
        raise HarnessError(f"`claude agents` lists no running session {session}")
    pid = entry.get("pid")
    if not isinstance(pid, int):
        if entry.get("kind") != "background":
            raise HarnessError(
                f"`claude agents` names no process for session {session}"
            )
        resumed = run(["claude", "--bg", "--resume", session, "--", text], env)
        if resumed.returncode:
            raise failure("claude --bg --resume", resumed)
        return "Woke the background job, whose worker had retired, with the message."
    # Each session's record in Claude Code's registry names its socket, and the key
    # beside it the token the socket takes. The frame names the session, so a socket
    # that has passed to another one drops it.
    registry = claude_code_config() / "sessions"
    try:
        record = json.loads((registry / f"{pid}.json").read_text(encoding="utf-8"))
        key = next(registry.glob(f"{pid}.*.key"))
        token = json.loads(key.read_text(encoding="utf-8"))["peerToken"]
        frames = [
            {"type": "auth", "token": token},
            {
                "type": "user",
                "session_id": session,
                "message": {"role": "user", "content": text},
            },
        ]
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as peer:
            peer.settimeout(5)
            peer.connect(record["messagingSocketPath"])
            peer.sendall("".join(json.dumps(frame) + "\n" for frame in frames).encode())
    except (OSError, ValueError, KeyError, StopIteration) as error:
        raise HarnessError(
            f"Claude Code's messaging socket for session {session} didn't take the "
            f"message: {error!r}"
        ) from error
    return "Put the message into the session's messaging socket."


def send_codex(session: str, text: str, env: dict[str, str]) -> str:
    if not launch.CODEX_BINARY.is_file():
        raise HarnessError(f"Codex sessions need the Codex app at {launch.CODEX_APP}")
    queued = run(
        [str(launch.CODEX_BINARY), "queue", "--thread", session, f"--message={text}"],
        env,
    )
    if queued.returncode:
        raise failure("codex queue", queued)
    return "Queued the message, which the chat takes once its current turn ends."


def send_antigravity(session: str, text: str, env: dict[str, str]) -> str:
    endpoint = antigravity_endpoint()
    # `send-message` succeeds for a conversation the app doesn't have.
    try:
        antigravity_call(endpoint, "GetConversation", {"conversationId": session})
    except (urllib.error.URLError, OSError, ValueError) as error:
        raise HarnessError(
            f"Antigravity has no conversation {session} to send to: {error}"
        ) from error
    address, token = endpoint
    sent = run(
        ["agy", "agentapi", "send-message", "--title=Fleet", "--", session, text],
        {**env, "ANTIGRAVITY_LS_ADDRESS": address, "ANTIGRAVITY_CSRF_TOKEN": token},
    )
    if sent.returncode:
        raise failure("agy agentapi send-message", sent)
    return "Sent the message into the conversation."


def cmd_send(harness: str, session: str) -> int:
    text = sys.stdin.read().strip()
    env = launch_environment(dict(os.environ))
    try:
        if not text:
            raise HarnessError("the message on standard input is empty")
        if harness == "claude-code":
            result = {"ok": True, "sent": send_claude_code(session, text, env)}
        elif harness == "codex":
            result = {"ok": True, "sent": send_codex(session, text, env)}
        elif harness == "antigravity":
            result = {"ok": True, "sent": send_antigravity(session, text, env)}
        else:
            raise HarnessError(f"Fleet can't message a session of {harness}")
    except HarnessError as error:
        result = {"ok": False, "error": str(error)}
    held = {"harness": harness, "session_id": session}
    print(json.dumps({"ok": result["ok"], **held, **result}))
    return 0 if result["ok"] else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="leaf package run fleet sessions.py",
        description="List the machine's running agent sessions for Fleet, or message one.",
    )
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("list", help="print the running sessions as JSON")
    watch = commands.add_parser("watch", help="keep a Fleet page's list of sessions")
    watch.add_argument("page", type=Path, help="the Fleet page's directory")
    send = commands.add_parser("send", help="send standard input into a session")
    send.add_argument("harness", help="claude-code, codex or antigravity")
    send.add_argument("session", help="the session's id in its harness")
    args = parser.parse_args(argv)
    if args.command == "list":
        try:
            print(json.dumps({"sessions": running_sessions()}, indent=2))
        except HarnessError as error:
            sys.exit(f"Couldn't list the sessions: {error}")
        return 0
    if args.command == "watch":
        return cmd_watch(args.page.expanduser().resolve())
    return cmd_send(args.harness, args.session)


if __name__ == "__main__":
    raise SystemExit(main())
